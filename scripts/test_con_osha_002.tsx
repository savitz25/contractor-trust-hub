/**
 * CON-OSHA-002 publication allow-list. Default remains Florida and New Jersey.
 * California is known and stays unpublished unless CON_OSHA_PROFILE_STATES
 * includes CA. License state comes from source_system, not from home_state.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OshaSafetyRecord } from "../components/contractor/OshaSafetyRecord";
import { OSHA_PREVIEW_SAMPLES, previewRecord } from "../data/preview/con-osha-001-fixtures";
import {
  cachedOshaPublicationPredicate,
  enrichedSitemapPageSql,
  gateCachedOshaSignal,
  oshaCacheStatesAllowSignal,
  profileEnrichmentRefreshSelectSql,
  signalsFromFlags,
} from "../lib/contractors/profile-enrichment";
import {
  isOshaDetailEnabled,
  isOshaProfileEnabled,
  isOshaPublishableState,
  OSHA_PUBLISHABLE_STATES,
  oshaPublishedStates,
  OSHA_DETAIL_FLAG,
  OSHA_PROFILE_FLAG,
  OSHA_PROFILE_STATES_FLAG,
} from "../lib/osha/flag";
import {
  formatCurrentCitedPenalty,
  isOshaAggregateHeld,
  isOshaDetailHeld,
  isOshaPilotState,
  loadPublicOshaMatches,
  normalizeOshaLicenseKey,
  oshaLicenseQueriesForPage,
  oshaStateForLicenseSource,
  oshaStateLicenseLabel,
  PUBLIC_OSHA_MATCH_SQL,
  toPublicOshaRecord,
} from "../lib/osha/public-record";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const EXPANSION = ["CA", "VA", "LA", "NV", "AZ", "TN"] as const;
const PUBLISHABLE = ["FL", "NJ", "CA", "VA", "LA", "NV", "AZ", "TN"] as const;
const PUBLISHED = "FL,NJ,VA,LA,NV,AZ,TN";
const CANONICAL = ["FL", "NJ", "VA", "LA", "NV", "AZ", "TN"] as const;
const HOME_STATES = ["VA", "NV", "TN", "CA", null, undefined] as const;

function source(overrides: Record<string, unknown> = {}) {
  return { ...OSHA_PREVIEW_SAMPLES[0].source, ...overrides };
}

function matchRow(state: string, licenseKey: string) {
  return {
    id: "m-1",
    license_key: licenseKey,
    state,
    match_tier: "exact",
    n_inspections: 1,
    first_open: "2020-01-01",
    last_open: "2020-01-01",
    n_citation_items: 0,
    n_serious: 0,
    current_penalty_amount: 0,
    n_with_final_order: 0,
    n_contested: 0,
  };
}

function publishedEnv(raw = PUBLISHED) {
  return { [OSHA_PROFILE_STATES_FLAG]: raw };
}

test("publication allow-list defaults to Florida and New Jersey", () => {
  assert.deepEqual([...oshaPublishedStates({})], ["FL", "NJ"]);
  assert.deepEqual([...oshaPublishedStates({ [OSHA_PROFILE_STATES_FLAG]: "  " })], ["FL", "NJ"]);
  assert.deepEqual([...OSHA_PUBLISHABLE_STATES], [...PUBLISHABLE]);
  assert.equal(isOshaPublishableState("CA"), true);
  assert.equal(isOshaPilotState("FL", {}), true);
  assert.equal(isOshaPilotState("CA", {}), false);
  assert.equal(isOshaPilotState("TX", {}), false);
});

test("each publishable state can be added and California stays out when the env omits CA", () => {
  for (const state of EXPANSION) {
    assert.deepEqual(
      [...oshaPublishedStates({ [OSHA_PROFILE_STATES_FLAG]: state })],
      ["FL", "NJ", state],
    );
    assert.equal(isOshaPilotState(state, { [OSHA_PROFILE_STATES_FLAG]: state }), true);
  }
  assert.equal(isOshaPilotState("CA", publishedEnv()), false);
  assert.deepEqual([...oshaPublishedStates(publishedEnv())], [...CANONICAL]);
  assert.equal(isOshaPilotState("VA", { [OSHA_PROFILE_STATES_FLAG]: "CA,VA" }), true);
  assert.deepEqual(
    [...oshaPublishedStates({ [OSHA_PROFILE_STATES_FLAG]: "CA,VA,LA,NV,AZ,TN" })],
    [...PUBLISHABLE],
  );
  assert.deepEqual(
    [...oshaPublishedStates({ [OSHA_PROFILE_STATES_FLAG]: "TN,AZ,NV,LA,VA,NJ,FL" })],
    [...CANONICAL],
  );
});

test("unknown states fail closed to Florida and New Jersey", () => {
  for (const raw of ["MA", "GA", "OH", "NC", "CA,TX", "CA,MA", "not-a-state"]) {
    assert.deepEqual([...oshaPublishedStates({ [OSHA_PROFILE_STATES_FLAG]: raw })], ["FL", "NJ"]);
    assert.equal(isOshaPilotState("CA", { [OSHA_PROFILE_STATES_FLAG]: raw }), false);
    assert.equal(isOshaPilotState("VA", { [OSHA_PROFILE_STATES_FLAG]: raw }), false);
  }
});

test("profile and detail flags stay independent of the state list", () => {
  const env = {
    [OSHA_PROFILE_FLAG]: "1",
    [OSHA_DETAIL_FLAG]: "off",
    [OSHA_PROFILE_STATES_FLAG]: "CA",
  };
  assert.equal(isOshaProfileEnabled(env), true);
  assert.equal(isOshaDetailEnabled(env), false);
  assert.equal(isOshaProfileEnabled({ [OSHA_PROFILE_STATES_FLAG]: "CA" }), false);
  assert.equal(isOshaDetailEnabled({ [OSHA_PROFILE_FLAG]: "1", [OSHA_PROFILE_STATES_FLAG]: "CA" }), false);
});

test("default read path does not query California unless the env lists CA", async () => {
  let queries = 0;
  const hidden = await loadPublicOshaMatches(
    { contractorId: "c-1", homeState: "CA", licenseKeys: ["100"] },
    { enabled: true, env: {}, query: async () => { queries += 1; return []; } },
  );
  assert.equal(hidden.queryCount, 0);
  assert.equal(queries, 0);
  assert.equal(toPublicOshaRecord(source({ state: "CA" }), {}), null);
  const closed = await loadPublicOshaMatches(
    { contractorId: "c-1", homeState: "CA", licenseKeys: ["100"] },
    { enabled: true, env: { [OSHA_PROFILE_STATES_FLAG]: "CA,OH" }, query: async () => { queries += 1; return []; } },
  );
  assert.equal(closed.queryCount, 0);
  const omitted = await loadPublicOshaMatches(
    {
      contractorId: "c-1",
      homeState: "CA",
      licenses: [{ sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" }],
    },
    { enabled: true, env: publishedEnv(), query: async () => { queries += 1; return [matchRow("CA", "1000379")]; } },
  );
  assert.equal(omitted.queryCount, 0);
  assert.equal(queries, 0);
  const seen: string[] = [];
  const authorized = await loadPublicOshaMatches(
    {
      contractorId: "c-1",
      homeState: "FL",
      licenses: [{ sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" }],
    },
    {
      enabled: true,
      env: publishedEnv("CA,VA"),
      query: async (_sql, params) => {
        queries += 1;
        seen.push(`${String(params[1])}:${(params[2] as string[]).join(",")}`);
        assert.deepEqual(params[3], [...PUBLISHABLE]);
        return [matchRow("CA", "1000379")];
      },
    },
  );
  assert.equal(authorized.queryCount, 1);
  assert.equal(queries, 1);
  assert.deepEqual(seen, ["CA:1000379"]);
  assert.equal(authorized.records?.[0]?.licenseKey, "1000379");
  assert.equal(oshaStateForLicenseSource("ca_cslb"), "CA");
});

test("an allowed expansion state reaches the existing aggregate query", async () => {
  let state = "";
  const result = await loadPublicOshaMatches(
    { contractorId: "c-1", homeState: "VA", licenseKeys: ["2705"] },
    {
      enabled: true,
      env: { [OSHA_PROFILE_STATES_FLAG]: "VA" },
      query: async (_sql, params) => {
        state = String(params[1]);
        assert.deepEqual(params[3], [...PUBLISHABLE]);
        return [matchRow("VA", "2705")];
      },
    },
  );
  assert.equal(state, "VA");
  assert.equal(result.queryCount, 1);
  assert.equal(result.records?.[0]?.state, "VA");
  assert.equal(result.records?.[0]?.licenseKey, "2705");
});

test("detail query stays behind the publication allow-list and honors the loader env", () => {
  const loader = read("lib/osha/load-inspection-details.ts");
  const gate = loader.indexOf("isOshaPilotState(input.state, env)");
  const held = loader.indexOf("isOshaDetailHeld(input.state, input.licenseKey)");
  const firstQuery = loader.indexOf("await run");
  assert.ok(gate > 0 && held > gate && firstQuery > held);
  assert.match(loader, /if \(!isOshaDetailEnabled\(env\)\)/);
  assert.doesNotMatch(loader, /if \(!isOshaDetailEnabled\(\)\)/);
  assert.doesNotMatch(loader, /\["FL", "NJ"\]\.includes\(input\.state\)/);
  assert.match(loader, /state = ANY\(\$5::text\[\]\)/);
  assert.equal(isOshaPilotState("CA", {}), false);
  assert.equal(isOshaPilotState("CA", { [OSHA_PROFILE_STATES_FLAG]: "CA" }), true);
  assert.equal(isOshaPilotState("FL", { [OSHA_PROFILE_STATES_FLAG]: "CA" }), true);
  assert.equal(isOshaDetailEnabled({ [OSHA_DETAIL_FLAG]: "off", [OSHA_PROFILE_STATES_FLAG]: "CA" }), false);
  assert.equal(isOshaDetailEnabled({ [OSHA_DETAIL_FLAG]: "1" }), true);
  const route = read("app/api/contractors/[contractorId]/osha-details/route.ts");
  assert.match(route, /if \(!isOshaDetailEnabled\(\)\)/);
});

test("Florida and New Jersey labels stay the same and California renders only when listed", () => {
  const florida = previewRecord("fl-exact-multi");
  const jersey = previewRecord("nj-exact-multi");
  assert.ok(florida && jersey);
  const floridaHtml = renderToStaticMarkup(React.createElement(OshaSafetyRecord, {
    records: [florida],
    correctionHref: "/corrections",
  }));
  const jerseyHtml = renderToStaticMarkup(React.createElement(OshaSafetyRecord, {
    records: [jersey],
    correctionHref: "/corrections",
  }));
  assert.match(floridaHtml, /Florida license CGC011008/);
  assert.match(jerseyHtml, /New Jersey license 13VH05973500/);
  assert.equal(oshaStateLicenseLabel("CA", "100"), "California license 100");
  assert.equal(oshaStateLicenseLabel("VA", "2705"), "Virginia license 2705");
  assert.equal(oshaStateLicenseLabel("LA", "123"), "Louisiana license 123");
  assert.equal(oshaStateLicenseLabel("NV", "123"), "Nevada license 123");
  assert.equal(oshaStateLicenseLabel("AZ", "123"), "Arizona license 123");
  assert.equal(oshaStateLicenseLabel("TN", "123"), "Tennessee license 123");
  assert.equal(oshaStateLicenseLabel("OH", "123"), "");
  assert.equal(toPublicOshaRecord(source({ state: "CA", licenseKey: "1000379" }), {}), null);
  const california = toPublicOshaRecord(
    source({ state: "CA", licenseKey: "1000379" }),
    { [OSHA_PROFILE_STATES_FLAG]: "CA" },
  );
  assert.equal(california?.state, "CA");
  assert.equal(california?.licenseKey, "1000379");
  const virginia = toPublicOshaRecord(
    source({ state: "VA", licenseKey: "2705" }),
    { [OSHA_PROFILE_STATES_FLAG]: "VA" },
  );
  assert.ok(virginia);
  const html = renderToStaticMarkup(React.createElement(OshaSafetyRecord, {
    records: [virginia],
    correctionHref: "/corrections",
  }));
  assert.match(html, /Virginia license 2705/);
  assert.doesNotMatch(html, /California license 100/);
  for (const sample of OSHA_PREVIEW_SAMPLES) {
    assert.ok(sample.state === "FL" || sample.state === "NJ");
    assert.notEqual(sample.source.state, "CA");
  }
});

test("null and explicit zero penalties stay distinct", () => {
  assert.equal(formatCurrentCitedPenalty(null), "—");
  assert.equal(formatCurrentCitedPenalty(0), "$0");
});

test("schema 020 is additive and the certified migrations stay FL and NJ", () => {
  const migration = read("schema/migrations/020_con_osha_002_state_expansion.sql");
  const earlier = read("schema/migrations/019_con_osha_001b_inspection_details.sql");
  const rollback = read("schema/rollback/020_con_osha_002_state_expansion.rollback.sql");
  assert.match(migration, /DRAFT ONLY: do not execute/);
  assert.match(migration, /state IN \('FL', 'NJ', 'CA', 'VA', 'LA', 'NV', 'AZ', 'TN'\)/);
  assert.match(migration, /contractor_osha_license_matches_state_check/);
  assert.match(migration, /RAISE EXCEPTION/);
  assert.match(migration, /osha_matched_activity_nrs/);
  assert.match(migration, /incomplete_detail/);
  assert.doesNotMatch(migration, /FOR rec IN/);
  assert.match(earlier, /state IN \('FL', 'NJ'\)/);
  assert.doesNotMatch(earlier, /'CA'/);
  assert.match(rollback, /refuse to shrink OSHA state checks/);
  assert.match(rollback, /expansion_receipt_id IS NOT NULL/);
  assert.match(rollback, /DROP COLUMN IF EXISTS osha_matched_activity_nrs/);
  assert.doesNotMatch(rollback, /^DELETE FROM contractors/m);
  const detailSql = read("lib/osha/load-inspection-details.ts");
  assert.equal(detailSql.includes("osha_matched_activity_nrs"), false);
  assert.match(detailSql, /isOshaDetailEnabled\(env\)/);
});

test("license source_system chooses the OSHA state and home_state does not", async () => {
  assert.equal(oshaStateForLicenseSource("fl_dbpr"), "FL");
  assert.equal(oshaStateForLicenseSource("nj_dca"), "NJ");
  assert.equal(oshaStateForLicenseSource("la_lslbc"), "LA");
  assert.equal(oshaStateForLicenseSource("az_roc"), "AZ");
  assert.equal(oshaStateForLicenseSource("va_dpor"), "VA");
  assert.equal(oshaStateForLicenseSource("nv_nscb"), "NV");
  assert.equal(oshaStateForLicenseSource("tn_blc"), "TN");
  assert.equal(oshaStateForLicenseSource("ca_cslb"), "CA");
  assert.equal(oshaStateForLicenseSource("tx_tdlr"), null);
  const page = read("app/contractors/[slug]/page.tsx");
  assert.match(page, /oshaLicenseQueriesForPage\(oshaLicenses\)/);
  assert.match(page, /licenses: oshaLicenses/);
  assert.match(page, /isOshaProfileEnabled\(\)/);
  assert.doesNotMatch(page, /homeState: isFlFull \? "FL" : "NJ"/);
  assert.doesNotMatch(page, /oshaProfileStateForPage/);

  for (const homeState of HOME_STATES) {
    for (const [sourceSystem, state, licenseKey] of [
      ["fl_dbpr", "FL", "CGC011008"],
      ["nj_dca", "NJ", "13VH05973500"],
    ] as const) {
      const calls: string[] = [];
      const result = await loadPublicOshaMatches(
        {
          contractorId: "c-1",
          homeState,
          licenses: [{ sourceSystem, externalKey: licenseKey }],
        },
        {
          enabled: true,
          env: publishedEnv(),
          query: async (_sql, params) => {
            calls.push(String(params[1]));
            assert.deepEqual(params[2], [licenseKey]);
            assert.deepEqual(params[3], [...PUBLISHABLE]);
            return [matchRow(state, licenseKey)];
          },
        },
      );
      assert.deepEqual(calls, [state], `${sourceSystem} home ${String(homeState)}`);
      assert.equal(result.records?.[0]?.state, state);
      assert.equal(result.records?.[0]?.licenseKey, licenseKey);
    }
  }
});

test("an isFlFull-shaped Florida license does not stay Florida because home_state is LA or AZ", async () => {
  for (const homeState of ["LA", "AZ"]) {
    const calls: string[] = [];
    await loadPublicOshaMatches(
      {
        contractorId: "c-1",
        homeState,
        licenses: [{ sourceSystem: "fl_dbpr", externalKey: "CGC011008" }],
      },
      {
        enabled: true,
        env: publishedEnv(),
        query: async (_sql, params) => {
          calls.push(String(params[1]));
          return [];
        },
      },
    );
    assert.deepEqual(calls, ["FL"]);
  }
  const expansion: string[] = [];
  await loadPublicOshaMatches(
    {
      contractorId: "c-1",
      homeState: "FL",
      licenses: [
        { sourceSystem: "la_lslbc", externalKey: "555" },
        { sourceSystem: "az_roc", externalKey: "555" },
      ],
    },
    {
      enabled: true,
      env: publishedEnv(),
      query: async (_sql, params) => {
        expansion.push(`${String(params[1])}:${(params[2] as string[]).join(",")}`);
        return [];
      },
    },
  );
  assert.deepEqual(expansion, ["LA:555", "AZ:555"]);
});

test("identical external keys stay in separate per-state queries", async () => {
  const calls: Array<{ state: string; keys: string[] }> = [];
  await loadPublicOshaMatches(
    {
      contractorId: "c-1",
      homeState: "CA",
      licenses: [
        { sourceSystem: "fl_dbpr", externalKey: "100" },
        { sourceSystem: "nj_dca", externalKey: "100" },
        { sourceSystem: "va_dpor", externalKey: "100" },
        { sourceSystem: "ca_cslb", externalKey: "100" },
        { sourceSystem: "tx_tdlr", externalKey: "100" },
      ],
    },
    {
      enabled: true,
      env: publishedEnv(),
      query: async (sql, params) => {
        assert.equal(sql, PUBLIC_OSHA_MATCH_SQL);
        calls.push({ state: String(params[1]), keys: params[2] as string[] });
        return [matchRow(String(params[1]), "100")];
      },
    },
  );
  assert.deepEqual(calls, [
    { state: "FL", keys: ["100"] },
    { state: "NJ", keys: ["100"] },
    { state: "VA", keys: ["100"] },
  ]);
  assert.deepEqual(
    oshaLicenseQueriesForPage([{ sourceSystem: "nv_nscb", externalKey: "0074919" }]),
    [],
  );
  assert.deepEqual(
    oshaLicenseQueriesForPage([
      { sourceSystem: "nv_nscb", externalKey: "0074919" },
      { sourceSystem: "nv_nscb", externalKey: "NV-NSCB:0074746" },
      { sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" },
    ]),
    [{ state: "CA", licenseKey: "1000379", sourceSystem: "ca_cslb" }],
  );
});

test("a cached osha signal requires stored states that intersect the allow-list", () => {
  const full = publishedEnv();
  assert.equal(oshaCacheStatesAllowSignal([], full), false);
  assert.equal(oshaCacheStatesAllowSignal(null, full), false);
  assert.equal(oshaCacheStatesAllowSignal(["CA"], full), false);
  assert.equal(oshaCacheStatesAllowSignal(["CA"], {}), false);
  assert.equal(oshaCacheStatesAllowSignal(["CA"], { [OSHA_PROFILE_STATES_FLAG]: "CA,VA" }), true);
  assert.equal(oshaCacheStatesAllowSignal(["VA"], {}), false);
  assert.equal(oshaCacheStatesAllowSignal(["NV"], {}), false);
  assert.equal(oshaCacheStatesAllowSignal(["VA", "FL"], {}), true);
  assert.equal(oshaCacheStatesAllowSignal(["NV"], full), true);
  const stale = gateCachedOshaSignal(["osha"], [], full);
  assert.equal(stale.oshaAllowed, false);
  assert.deepEqual(stale.signals, []);
  const removed = gateCachedOshaSignal(["discipline", "osha"], ["VA"], {});
  assert.equal(removed.oshaAllowed, false);
  assert.deepEqual(removed.signals, ["discipline"]);
  const folded = signalsFromFlags({ discipline: true, osha: removed.oshaAllowed });
  assert.equal(folded.enriched, true);
  assert.deepEqual(folded.signals, ["discipline"]);
  const allowed = gateCachedOshaSignal(["osha"], ["FL"], {});
  assert.equal(allowed.oshaAllowed, true);
  assert.deepEqual(allowed.signals, ["osha"]);
  const page = enrichedSitemapPageSql();
  assert.match(page, /c\.enriched/);
  assert.match(page, /osha_states/);
  assert.match(page, /'osha'/);
  assert.match(page, /ARRAY\['FL', 'NJ', 'CA', 'VA', 'LA', 'NV', 'AZ', 'TN'\]::text\[\]/);
  const narrowed = cachedOshaPublicationPredicate("c", {});
  assert.match(narrowed, /ARRAY\['FL', 'NJ', 'CA', 'VA', 'LA', 'NV', 'AZ', 'TN'\]::text\[\]/);
  assert.match(narrowed, /ARRAY\['FL', 'NJ'\]::text\[\]/);
  const refresh = profileEnrichmentRefreshSelectSql({
    oshaEnabled: true,
    oshaStates: ["FL", "NJ", "NV", "TN", "CA"],
  });
  assert.match(refresh, /source_system = 'fl_dbpr'/);
  assert.match(refresh, /source_system = 'nj_dca'/);
  assert.match(refresh, /source_system = 'ca_cslb'/);
  assert.match(refresh, /source_system = 'la_lslbc'/);
  assert.match(refresh, /source_system = 'az_roc'/);
  assert.match(refresh, /source_system = 'va_dpor'/);
  assert.match(refresh, /source_system = 'nv_nscb'/);
  assert.match(refresh, /source_system = 'tn_blc'/);
  assert.match(refresh, /btrim\(o\.state\) IN \('FL', 'NJ', 'NV', 'TN', 'CA'\)/);
  assert.match(refresh, /0074919/);
  assert.match(refresh, /0074746/);
  const californiaOnly = profileEnrichmentRefreshSelectSql({ oshaEnabled: true, oshaStates: ["CA"] });
  assert.match(californiaOnly, /btrim\(o\.state\) IN \('CA'\)/);
  assert.match(californiaOnly, /source_system = 'ca_cslb'/);
  const omitted = profileEnrichmentRefreshSelectSql({
    oshaEnabled: true,
    oshaStates: ["FL", "NJ", "VA", "LA", "NV", "AZ", "TN"],
  });
  assert.match(omitted, /source_system = 'ca_cslb'/);
  assert.match(omitted, /btrim\(o\.state\) IN \('FL', 'NJ', 'VA', 'LA', 'NV', 'AZ', 'TN'\)/);
  assert.doesNotMatch(omitted, /IN \([^)]*'CA'/);
  const loader = read("lib/contractors/profile-enrichment-load.ts");
  assert.match(loader, /gateCachedOshaSignal/);
  assert.match(loader, /42703/);
  assert.match(loader, /osha_states: \[\]/);
  const migration = read("schema/migrations/022_contractor_profile_enrichment_osha_states.sql");
  const rollback = read("schema/rollback/022_contractor_profile_enrichment_osha_states.sql");
  assert.match(migration, /Do not apply/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS osha_states TEXT\[\] NOT NULL DEFAULT ARRAY\[\]::text\[\]/);
  assert.doesNotMatch(migration, /CHECK/);
  assert.match(rollback, /DROP COLUMN IF EXISTS osha_states/);
});

test("Nevada held keys are blocked on the aggregate path and Florida held keys stay visible", async () => {
  for (const licenseKey of ["0074919", "0074746"]) {
    assert.equal(isOshaAggregateHeld("NV", licenseKey), true);
    assert.equal(isOshaDetailHeld("NV", licenseKey), true);
    assert.equal(toPublicOshaRecord(source({ state: "NV", licenseKey }), publishedEnv()), null);
    let queries = 0;
    const hidden = await loadPublicOshaMatches(
      {
        contractorId: "c-1",
        homeState: "FL",
        licenses: [{ sourceSystem: "nv_nscb", externalKey: licenseKey }],
      },
      {
        enabled: true,
        env: publishedEnv(),
        query: async () => {
          queries += 1;
          return [matchRow("NV", licenseKey)];
        },
      },
    );
    assert.equal(queries, 0);
    assert.equal(hidden.records, null);
    const legacy = await loadPublicOshaMatches(
      { contractorId: "c-1", homeState: "NV", licenseKeys: [licenseKey] },
      {
        enabled: true,
        env: publishedEnv(),
        query: async () => {
          queries += 1;
          return [matchRow("NV", licenseKey)];
        },
      },
    );
    assert.equal(queries, 0);
    assert.equal(legacy.records, null);
  }
  let kept = "";
  const mixed = await loadPublicOshaMatches(
    { contractorId: "c-1", homeState: "NV", licenseKeys: ["0074919", "0074746", "8888888"] },
    {
      enabled: true,
      env: publishedEnv(),
      query: async (_sql, params) => {
        kept = (params[2] as string[]).join(",");
        return [matchRow("NV", "8888888")];
      },
    },
  );
  assert.equal(kept, "8888888");
  assert.equal(mixed.records?.[0]?.licenseKey, "8888888");
  for (const licenseKey of ["CCC1329816", "CGC1519699"]) {
    assert.equal(isOshaAggregateHeld("FL", licenseKey), false);
    assert.equal(isOshaDetailHeld("FL", licenseKey), true);
    const record = toPublicOshaRecord(source({ state: "FL", licenseKey }), {});
    assert.ok(record);
    assert.equal(record.detailEligible, false);
    const loaded = await loadPublicOshaMatches(
      {
        contractorId: "c-1",
        licenses: [{ sourceSystem: "fl_dbpr", externalKey: licenseKey }],
      },
      {
        enabled: true,
        env: {},
        query: async (_sql, params) => {
          assert.deepEqual(params[2], [licenseKey]);
          return [matchRow("FL", licenseKey)];
        },
      },
    );
    assert.equal(loaded.queryCount, 1);
    assert.equal(loaded.records?.[0]?.detailEligible, false);
  }
  assert.equal(toPublicOshaRecord(source({ state: "FL", licenseKey: "CGC011008" }), {})?.detailEligible, true);
});

test("prefixed expansion keys query the bare OSHA key and both Nevada hold forms stay blocked", async () => {
  const pairs = [
    ["az_roc", "AZ", "AZ-ROC:", "344771"],
    ["la_lslbc", "LA", "LA-LSLBC:", "60464"],
    ["nv_nscb", "NV", "NV-NSCB:", "0082561"],
    ["tn_blc", "TN", "TN-BLC:", "60245"],
    ["va_dpor", "VA", "VA-DPOR:", "2701015002"],
  ] as const;
  for (const [sourceSystem, state, prefix, bare] of pairs) {
    assert.equal(normalizeOshaLicenseKey(`${prefix}${bare}`, { sourceSystem }), bare);
    assert.equal(normalizeOshaLicenseKey(bare, { sourceSystem }), bare);
    assert.equal(normalizeOshaLicenseKey(`${prefix}${bare}`, { state }), bare);
    assert.equal(normalizeOshaLicenseKey(`${prefix}${bare}`, { sourceSystem, state }), bare);
    assert.equal(normalizeOshaLicenseKey(prefix, { sourceSystem }), null);
    for (const externalKey of [`${prefix}${bare}`, bare]) {
      const queries: string[][] = [];
      const result = await loadPublicOshaMatches(
        { contractorId: "c-1", licenses: [{ sourceSystem, externalKey }] },
        {
          enabled: true,
          env: publishedEnv(),
          query: async (_sql, params) => {
            queries.push(params[2] as string[]);
            return [matchRow(state, bare)];
          },
        },
      );
      assert.deepEqual(queries, [[bare]], `${sourceSystem} ${externalKey}`);
      assert.equal(result.records?.[0]?.licenseKey, bare);
    }
  }
  assert.equal(normalizeOshaLicenseKey("CCC1328160", { sourceSystem: "fl_dbpr" }), "CCC1328160");
  assert.equal(normalizeOshaLicenseKey("LA-LSLBC:60464", { sourceSystem: "fl_dbpr" }), "LA-LSLBC:60464");
  assert.equal(normalizeOshaLicenseKey("NJ-HIC:13VH09456600", { sourceSystem: "nj_dca", state: "NJ" }), "NJ-HIC:13VH09456600");
  assert.equal(normalizeOshaLicenseKey("CA-CSLB:1000379", { sourceSystem: "ca_cslb" }), "1000379");
  assert.equal(normalizeOshaLicenseKey("1000379", { sourceSystem: "ca_cslb" }), "1000379");
  assert.equal(normalizeOshaLicenseKey("CA-CSLB:1000379", { state: "CA" }), "1000379");
  assert.equal(normalizeOshaLicenseKey("CA-CSLB:1000379", { sourceSystem: "ca_cslb", state: "CA" }), "1000379");
  assert.equal(normalizeOshaLicenseKey("CA-CSLB:", { sourceSystem: "ca_cslb" }), null);
  assert.equal(normalizeOshaLicenseKey("471202", { sourceSystem: "ca_cslb" }), "471202");
  assert.equal(normalizeOshaLicenseKey("471202", { state: "CA" }), "471202");
  assert.equal(normalizeOshaLicenseKey("LA-LSLBC:60464", { sourceSystem: "ca_cslb" }), "LA-LSLBC:60464");
  assert.equal(normalizeOshaLicenseKey("60464", { sourceSystem: "la_lslbc", state: "FL" }), null);
  assert.equal(normalizeOshaLicenseKey("100", { sourceSystem: "tx_tdlr" }), null);
  assert.deepEqual(
    oshaLicenseQueriesForPage([{ sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" }]),
    [{ state: "CA", licenseKey: "1000379", sourceSystem: "ca_cslb" }],
  );
  const caSeen: string[][] = [];
  const caLoaded = await loadPublicOshaMatches(
    { contractorId: "c-1", licenses: [{ sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" }] },
    {
      enabled: true,
      env: publishedEnv("FL,NJ,CA"),
      query: async (_sql, params) => {
        caSeen.push(params[2] as string[]);
        return [matchRow("CA", "1000379")];
      },
    },
  );
  assert.deepEqual(caSeen, [["1000379"]]);
  assert.equal(caLoaded.records?.[0]?.state, "CA");
  assert.equal(caLoaded.records?.[0]?.licenseKey, "1000379");
  let omittedQueries = 0;
  const caOmitted = await loadPublicOshaMatches(
    { contractorId: "c-1", licenses: [{ sourceSystem: "ca_cslb", externalKey: "CA-CSLB:1000379" }] },
    { enabled: true, env: publishedEnv(), query: async () => { omittedQueries += 1; return [matchRow("CA", "1000379")]; } },
  );
  assert.equal(omittedQueries, 0);
  assert.equal(caOmitted.records, null);

  for (const licenseKey of ["0074919", "0074746", "NV-NSCB:0074919", "NV-NSCB:0074746"]) {
    assert.equal(isOshaAggregateHeld("NV", licenseKey), true);
    assert.equal(isOshaDetailHeld("NV", licenseKey), true);
    assert.equal(toPublicOshaRecord(source({ state: "NV", licenseKey: "0074919" }), publishedEnv()), null);
    let queries = 0;
    const hidden = await loadPublicOshaMatches(
      { contractorId: "c-1", licenses: [{ sourceSystem: "nv_nscb", externalKey: licenseKey }] },
      {
        enabled: true,
        env: publishedEnv(),
        query: async () => {
          queries += 1;
          return [matchRow("NV", "0074919")];
        },
      },
    );
    assert.equal(queries, 0, licenseKey);
    assert.equal(hidden.records, null);
  }

  const card = read("components/contractor/OshaSafetyRecord.tsx");
  assert.match(card, /license=\$\{encodeURIComponent\(record\.licenseKey \?\? ""\)\}/);
  assert.doesNotMatch(card, /externalKey/);
  const louisiana = toPublicOshaRecord(source({ id: "m-la", state: "LA", licenseKey: "60464" }), publishedEnv());
  assert.equal(louisiana?.licenseKey, "60464");
  assert.equal(louisiana?.detailEligible, true);

  const refresh = profileEnrichmentRefreshSelectSql({
    oshaEnabled: true,
    oshaStates: ["FL", "NJ", "VA", "LA", "NV", "AZ", "TN"],
  });
  for (const prefix of ["AZ-ROC:", "CA-CSLB:", "LA-LSLBC:", "NV-NSCB:", "TN-BLC:", "VA-DPOR:"]) {
    assert.equal(refresh.includes(prefix), true, prefix);
  }
  assert.match(refresh, /WHEN 'fl_dbpr' THEN btrim\(l_osha\.external_key\)/);
  assert.match(refresh, /WHEN 'nj_dca' THEN btrim\(l_osha\.external_key\)/);
  assert.match(refresh, /WHEN 'ca_cslb' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'CA-CSLB:%'/);
  assert.match(refresh, /WHEN 'az_roc' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'AZ-ROC:%'/);
  assert.match(refresh, /WHEN 'la_lslbc' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'LA-LSLBC:%'/);
  assert.match(refresh, /WHEN 'nv_nscb' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'NV-NSCB:%'/);
  assert.match(refresh, /WHEN 'tn_blc' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'TN-BLC:%'/);
  assert.match(refresh, /WHEN 'va_dpor' THEN CASE WHEN btrim\(l_osha\.external_key\) LIKE 'VA-DPOR:%'/);
  assert.match(refresh, /ELSE NULL/);
  assert.match(refresh, /NV-NSCB:0074919/);
  assert.match(refresh, /NV-NSCB:0074746/);
  assert.match(refresh, /'0074919', 'NV-NSCB:0074919', '0074746', 'NV-NSCB:0074746'/);
  assert.match(refresh, /source_system = 'ca_cslb'/);
  assert.match(refresh, /btrim\(o\.state\) IN \('FL', 'NJ', 'VA', 'LA', 'NV', 'AZ', 'TN'\)/);
  assert.doesNotMatch(refresh, /IN \([^)]*'CA'/);
  assert.match(read("scripts/refresh_contractor_profile_enrichment.mjs"), /profileEnrichmentRefreshSelectSql/);
  const loader = read("lib/osha/load-inspection-details.ts");
  assert.ok(loader.indexOf("normalizeOshaLicenseKey(input.licenseKey") < loader.indexOf("isOshaPilotState(input.state, env)"));
  const route = read("app/api/contractors/[contractorId]/osha-details/route.ts");
  assert.ok(route.indexOf("normalizeOshaLicenseKey(") < route.indexOf("await loadPublicOshaInspectionDetails"));
});

test("held keys and a disabled detail env throw before the detail query", () => {
  const dir = mkdtempSync(join(tmpdir(), "osha-detail-"));
  const script = join(dir, "detail.mts");
  writeFileSync(script, `
import { mock } from "node:test";
let queries = 0;
const seen = [];
mock.module("@/lib/db", {
  namedExports: {
    query: async (_sql, params) => {
      queries += 1;
      seen.push(params[3]);
      return [];
    },
  },
});
const mod = await import(${JSON.stringify(pathToFileURL(join(root, "lib/osha/load-inspection-details.ts")).href)});
const input = {
  contractorId: "11111111-1111-4111-8111-111111111111",
  publicMatchId: "22222222-2222-4222-8222-222222222222",
};
const published = { CON_OSHA_001B_DETAIL: "1", CON_OSHA_PROFILE_STATES: ${JSON.stringify(PUBLISHED)} };
async function once(state, licenseKey, env) {
  const before = queries;
  try {
    await mod.loadPublicOshaInspectionDetails({ ...input, state, licenseKey }, { env });
    return { state, licenseKey, threw: false, queries: queries - before };
  } catch (error) {
    return { state, licenseKey, threw: true, reason: error.reason || error.message, queries: queries - before };
  }
}
const held = [];
for (const [state, licenseKey] of [["NV", "0074919"], ["NV", "0074746"], ["NV", "NV-NSCB:0074919"], ["NV", "NV-NSCB:0074746"], ["FL", "CCC1329816"], ["FL", "CGC1519699"]]) {
  held.push(await once(state, licenseKey, published));
}
const prefixed = [];
for (const [state, licenseKey, bare] of [["AZ", "AZ-ROC:344771", "344771"], ["LA", "LA-LSLBC:60464", "60464"], ["NV", "NV-NSCB:0082561", "0082561"], ["TN", "TN-BLC:60245", "60245"], ["VA", "VA-DPOR:2701015002", "2701015002"], ["FL", "CCC1328160", "CCC1328160"], ["NJ", "NJ-HIC:13VH09456600", "NJ-HIC:13VH09456600"]]) {
  const before = seen.length;
  const row = await once(state, licenseKey, published);
  prefixed.push({ ...row, queried: seen.slice(before), bare });
}
const argumentOff = await once("NV", "8888888", { CON_OSHA_001B_DETAIL: "off", CON_OSHA_PROFILE_STATES: ${JSON.stringify(PUBLISHED)} });
const argumentOn = await once("NV", "8888888", published);
const californiaOmitted = await once("CA", "CA-CSLB:1000379", { CON_OSHA_001B_DETAIL: "1", CON_OSHA_PROFILE_STATES: "FL,NJ,VA,LA,NV,AZ,TN" });
const includedBefore = seen.length;
const californiaIncluded = await once("CA", "CA-CSLB:1000379", { CON_OSHA_001B_DETAIL: "1", CON_OSHA_PROFILE_STATES: "CA,VA" });
const californiaQueried = seen.slice(includedBefore);
console.log(JSON.stringify({ held, prefixed, argumentOff, argumentOn, californiaOmitted, californiaIncluded: { ...californiaIncluded, queried: californiaQueried } }));
`);
  try {
    const result = spawnSync(
      process.execPath,
      [
        join(root, "node_modules", "tsx", "dist", "cli.mjs"),
        "--conditions=react-server",
        "--experimental-test-module-mocks",
        script,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, CON_OSHA_001B_DETAIL: "1", CON_OSHA_PROFILE_STATES: "CA" },
      },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const line = (result.stdout || "").trim().split(/\r?\n/).filter((item) => item.startsWith("{")).at(-1);
    assert.ok(line);
    const parsed = JSON.parse(line) as {
      held: Array<{ threw: boolean; reason: string; queries: number }>;
      prefixed: Array<{ threw: boolean; queries: number; queried: string[]; bare: string }>;
      argumentOff: { threw: boolean; reason: string; queries: number };
      argumentOn: { threw: boolean; queries: number };
      californiaOmitted: { threw: boolean; queries: number };
      californiaIncluded: { threw: boolean; queries: number; queried: string[] };
    };
    assert.equal(parsed.held.length, 6);
    for (const row of parsed.held) {
      assert.equal(row.threw, true);
      assert.equal(row.reason, "weak_or_unmatched");
      assert.equal(row.queries, 0);
    }
    assert.equal(parsed.prefixed.length, 7);
    for (const row of parsed.prefixed) {
      assert.equal(row.queries, 1);
      assert.deepEqual(row.queried, [row.bare]);
    }
    assert.equal(parsed.argumentOff.threw, true);
    assert.equal(parsed.argumentOff.reason, "weak_or_unmatched");
    assert.equal(parsed.argumentOff.queries, 0);
    assert.equal(parsed.argumentOn.queries, 1);
    assert.equal(parsed.californiaOmitted.threw, true);
    assert.equal(parsed.californiaOmitted.queries, 0);
    assert.equal(parsed.californiaIncluded.threw, true);
    assert.equal(parsed.californiaIncluded.queries, 1);
    assert.deepEqual(parsed.californiaIncluded.queried, ["1000379"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the enrichment refresh refuses an unintended state list before it connects", () => {
  function run(args: string[], env: NodeJS.ProcessEnv, fileText: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "osha-refresh-"));
    if (fileText != null) writeFileSync(join(dir, ".env.local"), fileText, "utf8");
    try {
      const result = spawnSync(
        process.execPath,
        [
          join(root, "node_modules", "tsx", "dist", "cli.mjs"),
          "--tsconfig",
          join(root, "scripts", "tsconfig.fl-county-code.json"),
          join(root, "scripts", "refresh_contractor_profile_enrichment.mjs"),
          ...args,
        ],
        { cwd: dir, encoding: "utf8", env },
      );
      const line = (result.stdout || "").trim().split(/\r?\n/).filter((item) => item.startsWith("{")).at(-1);
      assert.ok(line, "refresh script did not print JSON");
      return { status: result.status, body: JSON.parse(line) as { ok: boolean; reason: string; oshaStates: string[] } };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const clean: NodeJS.ProcessEnv = { ...process.env };
  delete clean.DATABASE_URL;
  delete clean.CON_OSHA_PROFILE_STATES;
  delete clean.CON_OSHA_001_PROFILE;
  delete clean.CON_OSHA_001B_DETAIL;
  const dry = run([], clean, null);
  assert.equal(dry.status, 2);
  assert.match(dry.body.reason, /pass --apply/);
  assert.deepEqual(dry.body.oshaStates, ["FL", "NJ"]);
  const sentinel = "postgresql://offline-refresh-must-not-connect.invalid/postgres";
  const optedIn = "FL,NJ,LA,VA,TN,NV,AZ,CA";
  const allowed = run(["--apply", "--states", optedIn], { ...clean, CON_OSHA_PROFILE_STATES: optedIn }, null);
  assert.equal(allowed.status, 2);
  assert.equal(allowed.body.reason, "no-database-url");
  assert.deepEqual(allowed.body.oshaStates, ["FL", "NJ", "CA", "VA", "LA", "NV", "AZ", "TN"]);
  const refused = run(["--apply", "--states", "CA,FL,NJ"], { ...clean, DATABASE_URL: sentinel }, "CON_OSHA_PROFILE_STATES=FL,NJ\n");
  assert.equal(refused.status, 2);
  assert.equal(refused.body.reason, "unintended-state-list");
  assert.deepEqual(refused.body.oshaStates, ["FL", "NJ"]);
  assert.equal(JSON.stringify(refused.body).includes("postgresql"), false);
  assert.equal(JSON.stringify(refused.body).includes("offline-refresh-must-not-connect"), false);
  const omitted = run(
    ["--apply", "--states", optedIn],
    { ...clean, CON_OSHA_PROFILE_STATES: "FL,NJ,LA,VA,TN,NV,AZ" },
    null,
  );
  assert.equal(omitted.status, 2);
  assert.equal(omitted.body.reason, "unintended-state-list");
  assert.deepEqual(omitted.body.oshaStates, [...CANONICAL]);
  const mismatch = run(
    ["--apply", "--states", "FL,NJ,VA"],
    { ...clean, CON_OSHA_PROFILE_STATES: "TN" },
    "CON_OSHA_PROFILE_STATES=VA\n",
  );
  assert.equal(mismatch.status, 2);
  assert.equal(mismatch.body.reason, "state-list-source-mismatch");
  const missing = run(["--apply"], { ...clean, CON_OSHA_PROFILE_STATES: "FL,NJ" }, null);
  assert.equal(missing.status, 2);
  assert.equal(missing.body.reason, "missing-intended-states");
  const unknown = run(["--apply", "--states", "FL,NJ,OH"], { ...clean, CON_OSHA_PROFILE_STATES: "FL,NJ,OH" }, null);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.body.reason, "unintended-state-list");
  const reordered = run(
    ["--apply", "--states", "TN,AZ,NV,LA,VA,NJ,FL"],
    { ...clean, CON_OSHA_PROFILE_STATES: "FL,NJ,LA,VA,AZ,NV,TN", DATABASE_URL: sentinel },
    null,
  );
  assert.equal(reordered.status, 2);
  assert.equal(reordered.body.reason, "unexpected-project");
  assert.deepEqual(reordered.body.oshaStates, [...CANONICAL]);
  assert.equal(JSON.stringify(reordered.body).includes("postgresql"), false);
});

test("the forty Tennessee missing citation-link rows stay outside any backfill", () => {
  const pipeline = read("scripts/con_osha_002/test_pipeline.py");
  assert.match(pipeline, /"TN": 40/);
  const names = readdirSync(join(root, "scripts", "con_osha_002"));
  assert.equal(names.some((name) => /backfill/i.test(name)), false);
});
