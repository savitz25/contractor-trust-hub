import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Server-only Postgres pool.
 *
 * Production (Vercel): use Supabase **Transaction pooler** URI:
 *   host:  *.pooler.supabase.com
 *   port:  6543  (Transaction; session :5432 remains supported during migration)
 *   user:  postgres.<project-ref>
 * Do not use the direct db.*.supabase.co host if the runtime lacks IPv6.
 *
 * Env: DATABASE_URL (preferred) or POSTGRES_URL.
 */

let pool: Pool | null = null;
const dbSession = new AsyncLocalStorage<PoolClient>();

export function hasDbSession(): boolean {
  return dbSession.getStore() != null;
}

/** Run fn on one caller-owned client. Nested calls keep the outer client. */
export async function withDbClient<T>(client: PoolClient, fn: () => Promise<T>): Promise<T> {
  if (dbSession.getStore()) return fn();
  return dbSession.run(client, fn);
}

/** Connect wait — keep under typical serverless function patience. */
const CONNECT_TIMEOUT_MS = 8_000;
/** Cap runaway Verify/list SQL so one search cannot pin the only pool client. */
const DEFAULT_STATEMENT_TIMEOUT_MS = 8_000;

/** Keep session-mode connection use flat; transaction mode can multiplex SSR reads. */
export function poolMaxForRuntime(
  connectionString: string,
  flags: { vercel: boolean; build: boolean; ci: boolean },
): number {
  if (flags.build || flags.ci) return 1;
  if (!flags.vercel) return 5;
  try {
    const url = new URL(connectionString);
    if (
      (url.protocol === "postgres:" || url.protocol === "postgresql:") &&
      /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/i.test(url.hostname) &&
      url.port === "6543"
    ) {
      return 2;
    }
  } catch {
    // Malformed and unknown connection strings retain the one-client limit.
  }
  return 1;
}

/**
 * pg 8.23 parses sslmode=require as verify-full, then Object.assign replaces
 * the Pool ssl option. Supabase's chain is self-signed, so that throws
 * SELF_SIGNED_CERT_IN_CHAIN before any query. Drop the verify-style flag and
 * keep the explicit rejectUnauthorized: false below. Leave sslmode=disable.
 */
function connectionStringForPool(connectionString: string): string {
  return connectionString
    .replace(/([?&])sslmode=(?:prefer|require|verify-ca|verify-full|no-verify)(?=&|$)/gi, "$1")
    .replace(/\?&/g, "?")
    .replace(/[?&]$/, "");
}

function getPool(): Pool {
  if (pool) return pool;
  const rawConnectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!rawConnectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add Supabase Transaction pooler URI (*.pooler.supabase.com:6543) to Vercel Production."
    );
  }

  // Guard against placeholder/redacted env (agent sandboxes) so we fail clearly.
  if (
    rawConnectionString.includes("[SENSITIVE]") ||
    rawConnectionString.length < 20 ||
    !rawConnectionString.includes("postgres")
  ) {
    throw new Error(
      "DATABASE_URL is missing or invalid. Use Supabase pooler (transaction port 6543 preferred), not a placeholder."
    );
  }

  const isSupabase =
    rawConnectionString.includes("supabase") ||
    rawConnectionString.includes("pooler.supabase");
  const needsSsl =
    isSupabase ||
    /sslmode=(?:prefer|require|verify-ca|verify-full|no-verify)/i.test(rawConnectionString) ||
    process.env.PGSSLMODE === "require" ||
    process.env.VERCEL === "1";

  // Fluid Compute can run concurrent requests in one isolate. A single client
  // makes unrelated profile reads queue until the 8s checkout timeout. Only
  // transaction pooling can safely multiplex a second Vercel client; retain
  // the old one-client limit for session pooling and builds.
  const isBuild =
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.npm_lifecycle_event === "build";
  const max = poolMaxForRuntime(rawConnectionString, {
    vercel: Boolean(process.env.VERCEL),
    build: isBuild,
    ci: Boolean(process.env.CI),
  });

  pool = new Pool({
    connectionString: connectionStringForPool(rawConnectionString),
    max,
    idleTimeoutMillis: isBuild ? 1_000 : 10_000,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    allowExitOnIdle: true,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });

  pool.on("error", (err) => {
    console.error("[db] idle client error", dbDiagnosticCode(err));
  });

  return pool;
}

export function isDbCapacityError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("EMAXCONNSESSION") ||
    msg.includes("max clients reached") ||
    msg.includes("too many clients") ||
    msg.includes("remaining connection slots") ||
    msg.includes("MaxClientsInSessionMode")
  );
}

export function isDbConnectTimeout(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("Connection terminated due to connection timeout") ||
    msg.includes("connect ETIMEDOUT") ||
    msg.includes("Connection terminated unexpectedly")
  );
}

export function isDbQueryTimeout(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("canceling statement due to statement timeout") ||
    msg.includes("Query read timeout") ||
    msg.includes("statement timeout")
  );
}

const NODE_DIAGNOSTIC_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ERR_INVALID_URL",
]);

/**
 * Stable product-facing error. Driver text is not returned.
 * Connect and query timeouts keep their existing public sentences.
 */
export function dbUserFacingError(err: unknown): string {
  if (isDbConnectTimeout(err) || isDbCapacityError(err)) {
    return "timeout exceeded when trying to connect";
  }
  if (isDbQueryTimeout(err)) {
    return "search took too long — try a more specific name or license number";
  }
  return "database error";
}

/** Log token only: kind plus an allowlisted node code or five-character SQLSTATE. */
export function dbDiagnosticCode(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  const kind = isDbConnectTimeout(err)
    ? "connect_timeout"
    : isDbQueryTimeout(err)
      ? "query_timeout"
      : isDbCapacityError(err)
        ? "capacity"
        : message.startsWith("DATABASE_URL is not set") || message.startsWith("DATABASE_URL is missing or invalid")
          ? "config"
          : "other";
  const parts = [`kind=${kind}`];
  const code = err !== null && typeof err === "object" && "code" in err && typeof err.code === "string" ? err.code : "";
  if (/^[0-9A-Z]{5}$/.test(code)) parts.push(`pg=${code}`);
  else if (NODE_DIAGNOSTIC_CODES.has(code)) parts.push(`node=${code}`);
  return parts.join(" ");
}

function logDbError(phase: string, err: unknown, sqlPreview: string): void {
  console.error(
    `[db] ${phase} ${dbDiagnosticCode(err)} sql=${sqlPreview.slice(0, 80).replace(/\s+/g, " ")}`
  );
}

async function connectPoolClient(): Promise<PoolClient> {
  const poolClient = getPool();
  try {
    return await poolClient.connect();
  } catch (err) {
    logDbError("connect", err, "CONNECT");
    if (isDbConnectTimeout(err) || isDbCapacityError(err)) {
      await new Promise((r) => setTimeout(r, 150));
      return await poolClient.connect();
    }
    throw err;
  }
}

/**
 * One session-pooler client for a batch of reads.
 * The outermost call connects and releases. Nested calls reuse that client
 * and must not connect again: the serverless pool allows one client.
 */
export async function withDbSession<T>(fn: () => Promise<T>): Promise<T> {
  if (dbSession.getStore()) return fn();
  const client = await connectPoolClient();
  try {
    return await withDbClient(client, fn);
  } finally {
    client.release();
  }
}

async function runOnClient<T extends QueryResultRow>(
  client: PoolClient,
  text: string,
  params: unknown[] | undefined,
  statementTimeoutMs: number
): Promise<T[]> {
  try {
    await client.query("BEGIN");
    // LOCAL resets on COMMIT/ROLLBACK, including in transaction-pooler mode.
    await client.query(`SET LOCAL statement_timeout = ${Math.max(1000, statementTimeoutMs)}`);
    const res = await client.query<T>(text, params);
    await client.query("COMMIT");
    return res.rows;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  }
}

async function queryOnce<T extends QueryResultRow>(
  text: string,
  params: unknown[] | undefined,
  statementTimeoutMs: number
): Promise<T[]> {
  const bound = dbSession.getStore();
  if (bound) return runOnClient<T>(bound, text, params, statementTimeoutMs);

  const poolClient = getPool();
  let client: PoolClient | null = null;
  try {
    client = await poolClient.connect();
    return await runOnClient<T>(client, text, params, statementTimeoutMs);
  } finally {
    client?.release();
  }
}

/**
 * Run SQL with statement timeout. Retries once only on connect/capacity errors
 * (not on query timeouts or application errors).
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  opts?: { statementTimeoutMs?: number }
): Promise<T[]> {
  const statementTimeoutMs = opts?.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS;
  try {
    return await queryOnce<T>(text, params, statementTimeoutMs);
  } catch (err) {
    logDbError("query", err, text);
    // A bound session already holds the only pool client. Connecting again would wait forever.
    if (!dbSession.getStore() && (isDbConnectTimeout(err) || isDbCapacityError(err))) {
      try {
        // Brief backoff then one reconnect attempt.
        await new Promise((r) => setTimeout(r, 150));
        return await queryOnce<T>(text, params, statementTimeoutMs);
      } catch (err2) {
        logDbError("query_retry", err2, text);
        throw err2;
      }
    }
    throw err;
  }
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  opts?: { statementTimeoutMs?: number }
): Promise<T | null> {
  const rows = await query<T>(text, params, opts);
  return rows[0] ?? null;
}
