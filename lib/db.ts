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
  /**
   * On a shared session pooler an idle client still holds one of the project's
   * session slots, so another instance's connect is refused
   * (MaxClientsInSessionMode) while this one sits idle. Serverless keeps an idle
   * client only briefly: long enough for the next read of the same request to
   * reuse it, short enough to free the slot for other instances.
   */
  const idleTimeoutMillis = isBuild
    ? 1_000
    : process.env.VERCEL
      ? Number(process.env.DB_SERVERLESS_IDLE_MS) || 150
      : 10_000;

  pool = new Pool({
    connectionString: connectionStringForPool(rawConnectionString),
    max,
    idleTimeoutMillis,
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
/** Checkouts admitted to the queue and not yet finished, including the running one. */
let queued = 0;

/** Most checkouts one instance holds in line. Beyond this, fail fast instead of piling up. */
const maxQueued = () => Number(process.env.DB_MAX_QUEUED_CHECKOUTS) || 64;
/** Longest a checkout may wait in line before it starts. */
const maxQueueWaitMs = () => Number(process.env.DB_MAX_QUEUE_WAIT_MS) || 8_000;
/** Total time spent retrying a connect the pooler refused for capacity. */
const capacityRetryBudgetMs = () => Number(process.env.DB_CAPACITY_RETRY_BUDGET_MS) || 6_000;

export type DbOverloadReason = "queue_full" | "queue_wait" | "pool_refused";

/** Raised locally when this instance is overloaded. Classified as capacity, never as a query fault. */
export class DbOverloadError extends Error {
  readonly reason: DbOverloadReason;

  constructor(reason: DbOverloadReason) {
    super(
      reason === "pool_refused"
        ? "MaxClientsInSessionMode: max clients reached in session mode"
        : `MaxClientsInSessionMode: local ${reason}`,
    );
    this.name = "DbOverloadError";
    this.reason = reason;
  }
}

/**
 * One checkout at a time per instance (the serverless pool holds one client).
 * The line is bounded by length and by wait so overload fails fast rather than
 * holding requests until the platform times them out.
 */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  if (queued >= maxQueued()) return Promise.reject(new DbOverloadError("queue_full"));
  queued += 1;
  const admitted = Date.now();
  const guarded = async () => {
    if (Date.now() - admitted > maxQueueWaitMs()) throw new DbOverloadError("queue_wait");
    return fn();
  };
  const run = poolTurn.then(guarded, guarded);
  poolTurn = run.then(
    () => undefined,
    () => undefined
  );
  return run.finally(() => {
    queued -= 1;
  });
}

const clientBorn = new WeakMap<PoolClient, number>();
/**
 * Longest one serverless instance keeps reusing a session slot. A busy
 * instance would otherwise hold its slot for as long as its own line stays
 * non-empty, and an instance refused for capacity could wait out its whole
 * retry budget. Closing the client at this age hands the slot back.
 */
const leaseMs = () => Number(process.env.DB_SERVERLESS_LEASE_MS) || 1_000;

/** Return the client; a client that failed, or that has held its slot long enough, is closed. */
function releaseClient(client: PoolClient, failed: boolean): void {
  const expired = Boolean(process.env.VERCEL) && Date.now() - (clientBorn.get(client) ?? 0) > leaseMs();
  client.release(failed || expired ? true : undefined);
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

/**
 * Connect. A pooler capacity refusal is retried with jittered exponential
 * backoff inside a fixed budget: slots free as other instances finish, and the
 * jitter keeps instances from retrying in step. A connect timeout is retried
 * once, as before. Nothing else is retried.
 */
async function connectPoolClient(): Promise<PoolClient> {
  const connect = testConnect ?? (() => getPool().connect());
  const started = Date.now();
  let delay = 25;
  let timeoutRetried = false;
  for (;;) {
    try {
      const client = await connect();
      if (!clientBorn.has(client)) clientBorn.set(client, Date.now());
      return client;
    } catch (err) {
      const capacity = isDbCapacityError(err);
      const timeout = !capacity && isDbConnectTimeout(err);
      const waited = Date.now() - started;
      if (capacity && waited + delay <= capacityRetryBudgetMs()) {
        await new Promise((r) => setTimeout(r, delay * (0.5 + Math.random())));
        delay = Math.min(delay * 2, 400);
        continue;
      }
      if (timeout && !timeoutRetried) {
        timeoutRetried = true;
        logDbError("connect", err, "CONNECT");
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      logDbError("connect", err, "CONNECT");
      // The budget above is the only capacity retry. A second query() retry
      // would stampede the same four session slots. Overload is not a query fault.
      if (capacity) throw new DbOverloadError("pool_refused");
      throw err;
    }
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
    let failed = false;
    try {
      return await withDbClient(client, fn);
    } catch (err) {
      failed = isDbConnectTimeout(err);
      throw err;
    } finally {
      releaseClient(client, failed);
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
    let failed = false;
    try {
      return await runOnClient<T>(client, text, params, statementTimeoutMs);
    } catch (err) {
      failed = isDbConnectTimeout(err);
      throw err;
    } finally {
      releaseClient(client, failed);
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
    // Local overload already waited its budget; retrying would only deepen the line.
    if (!dbSession.getStore() && !(err instanceof DbOverloadError) && (isDbConnectTimeout(err) || isDbCapacityError(err))) {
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
