import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Server-only Postgres pool.
 *
 * Production (Vercel): use Supabase **Session pooler** URI:
 *   host:  *.pooler.supabase.com
 *   port:  5432  (Session — not Transaction :6543)
 *   user:  postgres.<project-ref>
 * Do not use the direct db.*.supabase.co host if the runtime lacks IPv6.
 *
 * Env: DATABASE_URL (preferred) or POSTGRES_URL.
 */

export type DbPoolerMode = "session" | "transaction";

let activePoolerMode: DbPoolerMode = "session";
let testConnect: (() => Promise<PoolClient>) | null = null;

/**
 * Session pooler and direct Postgres keep one backend for the client connection,
 * so one session `SET statement_timeout` covers later statements on that client.
 * Transaction pooler (Supabase port 6543) may hand back the backend after each
 * autocommit statement, so a session SET would miss the next statement and could
 * leak onto another borrower. That URL stays on SET LOCAL inside a transaction.
 */
export function poolerModeFromConnectionString(connectionString: string): DbPoolerMode {
  const port = connectionPort(connectionString);
  return port === "6543" ? "transaction" : "session";
}

function connectionPort(connectionString: string): string {
  try {
    const url = new URL(connectionString.replace(/^postgres(ql)?:/i, "http:"));
    return url.port;
  } catch {
    return connectionString.match(/:(\d{2,5})(?:\/|\?|$)/)?.[1] ?? "";
  }
}

/** Test-only. Production refuses the hook so a request cannot replace the pool. */
export function setDbTestHooks(
  hooks: { connect?: (() => Promise<PoolClient>) | null; poolerMode?: DbPoolerMode } | null
): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("db test hooks are refused in production");
  }
  testConnect = hooks?.connect ?? null;
  activePoolerMode = hooks?.poolerMode ?? "session";
}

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
      "DATABASE_URL is not set. Add Supabase Session pooler URI (*.pooler.supabase.com:5432) to Vercel Production."
    );
  }

  // Guard against placeholder/redacted env (agent sandboxes) so we fail clearly.
  if (
    rawConnectionString.includes("[SENSITIVE]") ||
    rawConnectionString.length < 20 ||
    !rawConnectionString.includes("postgres")
  ) {
    throw new Error(
      "DATABASE_URL is missing or invalid. Use Supabase Session pooler (port 5432), not a placeholder."
    );
  }

  const isSupabase =
    rawConnectionString.includes("supabase") ||
    rawConnectionString.includes("pooler.supabase");
  activePoolerMode = poolerModeFromConnectionString(rawConnectionString);
  const needsSsl =
    isSupabase ||
    /sslmode=(?:prefer|require|verify-ca|verify-full|no-verify)/i.test(rawConnectionString) ||
    process.env.PGSSLMODE === "require" ||
    process.env.VERCEL === "1";

  // Session pooler caps clients per mode. Serverless: one client per isolate.
  const isBuild =
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.npm_lifecycle_event === "build";
  const max = process.env.VERCEL || isBuild || process.env.CI ? 1 : 5;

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

const preparedClients = new WeakSet<PoolClient>();
const clientTurn = new WeakMap<PoolClient, Promise<void>>();
let poolTurn: Promise<void> = Promise.resolve();

/**
 * One checkout at a time. The serverless pool allows one client. A second
 * connect while that client is busy waits until connectionTimeoutMillis and
 * surfaces as a profile 500. Queue the work instead of stacking connects.
 */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = poolTurn.then(fn, fn);
  poolTurn = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** node-pg clients reject overlapping queries. Serialize a shared session. */
function onClient<T>(client: PoolClient, fn: () => Promise<T>): Promise<T> {
  const prev = clientTurn.get(client) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  clientTurn.set(
    client,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

function logDbError(phase: string, err: unknown, sqlPreview: string): void {
  console.error(
    `[db] ${phase} ${dbDiagnosticCode(err)} sql=${sqlPreview.slice(0, 80).replace(/\s+/g, " ")}`
  );
}

async function connectPoolClient(): Promise<PoolClient> {
  if (testConnect) return testConnect();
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
 * The whole session, including its checkout, is on the pool queue so an
 * unrelated query cannot wait out the connection timeout behind it.
 */
export async function withDbSession<T>(fn: () => Promise<T>): Promise<T> {
  if (dbSession.getStore()) return fn();
  return enqueue(async () => {
    const client = await connectPoolClient();
    try {
      return await withDbClient(client, fn);
    } finally {
      client.release();
    }
  });
}

async function runOnClient<T extends QueryResultRow>(
  client: PoolClient,
  text: string,
  params: unknown[] | undefined,
  statementTimeoutMs: number
): Promise<T[]> {
  return onClient(client, async () => {
    const timeoutMs = Math.max(1000, Math.floor(statementTimeoutMs));
    // Transaction pooler and any non-default timeout stay inside a transaction.
    // SET LOCAL cannot leak onto the next request that reuses this connection,
    // and it cannot be split from the statement across two backends.
    if (activePoolerMode !== "session" || timeoutMs !== DEFAULT_STATEMENT_TIMEOUT_MS) {
      try {
        await client.query("BEGIN");
        await client.query(`SET LOCAL statement_timeout = ${timeoutMs}`);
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

    // Default profile and directory reads: one session SET, then the statement.
    // A BEGIN/SET LOCAL/COMMIT around every read was four pooler round trips
    // per statement and made Trust Reports miss a 2–3s budget.
    if (!preparedClients.has(client)) {
      await client.query(`SET statement_timeout = ${DEFAULT_STATEMENT_TIMEOUT_MS}`);
      preparedClients.add(client);
    }
    const res = await client.query<T>(text, params);
    return res.rows;
  });
}

async function queryOnce<T extends QueryResultRow>(
  text: string,
  params: unknown[] | undefined,
  statementTimeoutMs: number
): Promise<T[]> {
  const bound = dbSession.getStore();
  if (bound) return runOnClient<T>(bound, text, params, statementTimeoutMs);

  return enqueue(async () => {
    const client = await connectPoolClient();
    try {
      return await runOnClient<T>(client, text, params, statementTimeoutMs);
    } finally {
      client.release();
    }
  });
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
