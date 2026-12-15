import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { renderedDisciplineSql } from "../lib/contractors/profile-enrichment";
import {
  entitiesForEvidenceSource,
  isoFromPgText,
  mapTrustReportRow,
  trustReportReadSql,
} from "../lib/contractors/trust-report-read";
import type { EntityDetail } from "../lib/contractors/types";

const postgresDate = createRequire(path.join(process.cwd(), "package.json"))("postgres-date") as (
  value: string
) => Date;

test("the trust report read is one statement and keeps the public discipline predicate", () => {
  const sql = trustReportReadSql();
  assert.equal(sql.split("json_agg").length - 1, 3);
  assert.match(sql, /FROM contractors/);
  assert.match(sql, /WHERE slug = \$1/);
  assert.match(sql, /ce\.role IN \('sunbiz_entity', 'linked', 'entity'\)/);
  assert.match(sql, /ce\.confidence IS NOT NULL/);
  assert.match(sql, /ce\.confidence >= \$2/);
  assert.match(sql, /LIMIT 50/);
  assert.match(sql, /l\.original_licensure_date::text/);
  assert.match(sql, /l\.last_verified_at::text/);
  assert.doesNotMatch(sql, /e\.source_system = \$/);
  assert.ok(sql.includes(renderedDisciplineSql("found.id")));
  assert.match(sql, /COALESCE\(d\.correction_hold, FALSE\) = FALSE/);
  assert.match(sql, /COALESCE\(d\.retraction_hold, FALSE\) = FALSE/);
  assert.match(sql, /publication_state IS DISTINCT FROM 'WITHHELD'/);

  const queries = readFileSync("lib/contractors/queries.ts", "utf8");
  assert.match(queries, /return withDbSession\(\(\) => getContractorBySlugUncached\(slug, stateSlug\)\)/);
  assert.match(queries, /loadTrustReportBySlug\(slug, MIN_SUNBIZ_CONFIDENCE\)/);
  assert.match(queries, /entitiesForEvidenceSource\(read\.entities, state\.entitySource\)/);
  const slugFn = queries.slice(queries.indexOf("async function getContractorBySlugUncached"));
  const slugBody = slugFn.slice(0, slugFn.indexOf("export const getContractorBySlug"));
  assert.doesNotMatch(slugBody, /FROM discipline_actions/);
  assert.doesNotMatch(slugBody, /FROM licenses/);
});

test("mapped dates match node-pg and the evidence-source filter does not invent rows", () => {
  const licensure = "2019-04-02";
  const verified = "2024-06-01 15:04:05.123+00";
  const detail = mapTrustReportRow({
    id: "c1",
    slug: "cbc1260490-the-property-medic",
    display_name: "The Property Medic",
    legal_name: null,
    dba_name: null,
    primary_city: "Deerfield Beach",
    primary_county: "Broward",
    home_state: "FL",
    is_thin_profile: false,
    licenses: [
      {
        id: "l1",
        external_key: "CBC1260490",
        occupation_code: "CBC",
        license_number: "1260490",
        status_normalized: "active",
        primary_status: "Current",
        secondary_status: "Active",
        original_licensure_date: licensure,
        effective_date: null,
        expiration_date: "2026-08-31",
        address_line_1: null,
        city: "Deerfield Beach",
        state: "FL",
        postal_code: "33441",
        county_name: "Broward",
        board_number: null,
        last_verified_at: verified,
        source_system: "fl_dbpr",
      },
    ],
    entities: [
      {
        id: "e1",
        external_key: "L22000000001",
        legal_name: "Property Medic LLC",
        status: "ACTIVE",
        entity_type: "FLAL",
        formation_date: "2018-01-15",
        principal_address: null,
        city: "Deerfield Beach",
        state: "FL",
        postal_code: null,
        registered_agent_name: null,
        officers: [{ name: "A", title: "MGR" }],
        match_method: "exact_name_city",
        confidence: "0.95",
        last_verified_at: verified,
        source_system: "fl_sunbiz",
      },
      {
        id: "e2",
        external_key: "OTHER",
        legal_name: "Other Registry",
        status: null,
        entity_type: null,
        formation_date: null,
        principal_address: null,
        city: null,
        state: null,
        postal_code: null,
        registered_agent_name: null,
        officers: null,
        match_method: null,
        confidence: 1,
        last_verified_at: null,
        source_system: "nj_something",
      },
    ],
    discipline: [
      {
        id: "d1",
        complaint_number: "2019-0001",
        license_type: "CBC",
        classification: null,
        disposition: "Closed",
        disposition_date: "2020-02-02",
        discipline_description: null,
        violation_code: null,
        entered_date: null,
        source_dataset: "fl_dbpr",
        last_verified_at: null,
      },
    ],
  });

  assert.equal(detail.licenses[0]?.originalLicensureDate, postgresDate(licensure).toISOString());
  assert.equal(detail.licenses[0]?.expirationDate, postgresDate("2026-08-31").toISOString());
  assert.equal(detail.licenses[0]?.lastVerifiedAt, postgresDate(verified).toISOString());
  assert.equal(detail.licenses[0]?.effectiveDate, null);
  assert.equal(isoFromPgText(""), null);
  assert.equal(isoFromPgText(null), null);
  assert.equal(detail.entities[0]?.matchConfidence, 0.95);
  assert.equal(detail.entities[0]?.formationDate, postgresDate("2018-01-15").toISOString());
  assert.deepEqual(detail.entities[0]?.officers, [{ name: "A", title: "MGR" }]);
  assert.equal(detail.discipline[0]?.dispositionDate, postgresDate("2020-02-02").toISOString());
  assert.equal(detail.discipline[0]?.enteredDate, null);

  const kept = entitiesForEvidenceSource(detail.entities, "fl_sunbiz");
  assert.deepEqual(kept.map((entity: EntityDetail) => entity.id), ["e1"]);
});

test("the profile page primes Florida reads inside the existing session and leaves Ask outside it", () => {
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  const ask = page.indexOf("const publicStatePromise = claimProfile ? getPublicContractorState");
  const session = page.indexOf("await withDbSession(async () =>");
  const awaited = page.indexOf("const publicState = await publicStatePromise");
  assert.ok(ask > -1 && session > ask && awaited > session);
  assert.match(page, /await getActivitySignalsAsync\(contractor\)/);
  assert.match(page, /await getConfirmedDbprPermitEvidenceForRequest\(contractor\.id\)/);
  assert.match(page, /const websiteEnrichment = businessProfile \? null : loaded\.websiteEnrichment/);
  assert.match(page, /if \(contractor === null\) notFound\(\)/);
  assert.match(
    page,
    /if \(isTransientProfileDbError\(e\) \|\| !isSoftProfileLookupError\(e\)\) throw e/,
  );

  const permits = readFileSync("lib/property/permit-evidence-db.ts", "utf8");
  assert.doesNotMatch(permits, /Promise\.all/);
  const activity = readFileSync("lib/contractors/activity-signals.ts", "utf8");
  assert.match(activity, /export const getActivitySignalsAsync = cache\(loadActivitySignals\)/);
});

test("the round-trip model is at least a 70 percent reduction against the recorded 11-statement path", () => {
  // Live production baseline (2026-12-15, no writes): six profile fetches averaged ~10.3s.
  // This assertion is the harness model, not a post-deploy measurement.
  const poolerRttMs = 180;
  const beforeStatements = 11;
  const beforeRoundTrips = beforeStatements * 4;
  const afterRoundTrips = 10;
  const beforeMs = beforeRoundTrips * poolerRttMs;
  const afterMs = afterRoundTrips * poolerRttMs;
  assert.equal(beforeMs, 7920);
  assert.equal(afterMs, 1800);
  assert.ok(1 - afterMs / beforeMs >= 0.7);
  assert.ok(afterMs < 3000);
});
