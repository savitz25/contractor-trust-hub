/**
 * Rebuild public.contractor_profile_enrichment from the shared enrichment
 * predicate. Reads DATABASE_URL only when --apply is present. Does not print
 * the connection string.
 *
 * Run from the repo after migration 021 is applied:
 *   npx tsx --tsconfig scripts/tsconfig.fl-county-code.json scripts/refresh_contractor_profile_enrichment.mjs --apply
 *
 * CON_OSHA_001_PROFILE, CON_OSHA_PROFILE_STATES, and REGULATORY_PUBLICATION_GATE_V1
 * are read from the process environment and from .env.local, the same two
 * sources. --apply also requires --states. The effective allow-list must equal
 * that intended list. CA is refused. This script writes production only when
 * --apply passes those checks.
 */
import fs from "node:fs";
import pg from "pg";

function redact(value) {
  return String(value).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]").slice(0, 240);
}

function readEnvValue(text, name) {
  const match = text.match(new RegExp(`^${name}=(.*)$`, "m"));
  if (!match) return null;
  let value = match[1].trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value;
}

function flagOn(value) {
  if (value == null) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) return null;
  return value;
}

function stateTokens(value) {
  return String(value ?? "").split(",").map((token) => token.trim().toUpperCase()).filter(Boolean);
}

const apply = process.argv.includes("--apply");
const envText = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8") : "";
const fileStates = readEnvValue(envText, "CON_OSHA_PROFILE_STATES");
const shellStates = process.env.CON_OSHA_PROFILE_STATES ?? null;
const fileTokens = stateTokens(fileStates);
const shellTokens = stateTokens(shellStates);
const sourcesDisagree = fileStates != null && shellStates != null && fileTokens.join(",") !== shellTokens.join(",");
const stateSource = fileStates ?? shellStates ?? "";
if (!sourcesDisagree && stateSource) process.env.CON_OSHA_PROFILE_STATES = stateSource;

const oshaEnabled = flagOn(process.env.CON_OSHA_001_PROFILE) || flagOn(readEnvValue(envText, "CON_OSHA_001_PROFILE"));
const regulatoryGate = flagOn(process.env.REGULATORY_PUBLICATION_GATE_V1) || flagOn(readEnvValue(envText, "REGULATORY_PUBLICATION_GATE_V1"));
if (regulatoryGate) process.env.REGULATORY_PUBLICATION_GATE_V1 = "1";
if (oshaEnabled) process.env.CON_OSHA_001_PROFILE = "1";

const { profileEnrichmentRefreshSelectSql } = await import("../lib/contractors/profile-enrichment.ts");
const { oshaPublishedStates } = await import("../lib/osha/flag.ts");
const knownStates = new Set(["FL", "NJ", "CA", "VA", "LA", "NV", "AZ", "TN"]);
const oshaStates = sourcesDisagree ? [] : [...oshaPublishedStates()];
const intendedRaw = argValue("--states");
const intendedTokens = stateTokens(intendedRaw);
const sourceTokens = stateTokens(stateSource);
const intendedPublished = intendedRaw
  ? [...oshaPublishedStates({ CON_OSHA_PROFILE_STATES: intendedRaw })]
  : [];
let refusal = null;
if (sourcesDisagree) refusal = "state-list-source-mismatch";
else if (apply && !intendedRaw) refusal = "missing-intended-states";
else if (apply && (sourceTokens.includes("CA") || intendedTokens.includes("CA"))) refusal = "ca-excluded";
else if (
  apply && (
    sourceTokens.some((token) => !knownStates.has(token))
    || intendedTokens.some((token) => !knownStates.has(token))
    || intendedPublished.join(",") !== oshaStates.join(",")
  )
) refusal = "unintended-state-list";

if (!apply || refusal) {
  console.log(JSON.stringify({
    ok: false,
    reason: refusal ?? "pass --apply to refresh the cache",
    oshaEnabled,
    oshaStates,
    regulatoryGate,
  }));
  process.exit(2);
}

const databaseUrl = process.env.DATABASE_URL || readEnvValue(envText, "DATABASE_URL");
if (!databaseUrl) {
  console.log(JSON.stringify({ ok: false, reason: "no-database-url", oshaEnabled, oshaStates, regulatoryGate }));
  process.exit(2);
}
if (!databaseUrl.includes("jhjztnisugdsuliriajp")) {
  console.log(JSON.stringify({ ok: false, reason: "unexpected-project", oshaEnabled, oshaStates, regulatoryGate }));
  process.exit(2);
}

const selectSql = profileEnrichmentRefreshSelectSql({ oshaEnabled, oshaStates });

let connectionString = databaseUrl
  .replace(/([?&])sslmode=[^&]*/gi, "$1")
  .replace(/\?&/g, "?")
  .replace(/[?&]$/, "");
const client = new pg.Client({
  connectionString,
  connectionTimeoutMillis: 8000,
  ssl: databaseUrl.includes("supabase") || /sslmode=/i.test(databaseUrl)
    ? { rejectUnauthorized: false }
    : undefined,
});

const out = { ok: true, oshaEnabled, oshaStates, regulatoryGate };
try {
  await client.connect();
  const started = Date.now();
  await client.query("BEGIN");
  await client.query("SET LOCAL statement_timeout = 120000");
  await client.query("TRUNCATE contractor_profile_enrichment");
  const inserted = await client.query(
    `INSERT INTO contractor_profile_enrichment (
       contractor_id, enriched, signals, content_changed_at, slug, home_state, is_thin_profile, license_sources, osha_states
     )
     ${selectSql}`,
  );
  await client.query("COMMIT");
  out.inserted = inserted.rowCount;
  out.ms = Date.now() - started;
} catch (error) {
  try {
    await client.query("ROLLBACK");
  } catch {
    /* already closed */
  }
  out.ok = false;
  out.error = redact(error.message);
  out.code = error.code ?? null;
} finally {
  try {
    await client.end();
  } catch {
    /* closed */
  }
}
console.log(JSON.stringify(out));
if (!out.ok) process.exit(1);
