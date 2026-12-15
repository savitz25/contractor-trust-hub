import assert from "node:assert/strict";
import test from "node:test";
import type { PoolClient } from "pg";
import {
  poolerModeFromConnectionString,
  query,
  setDbTestHooks,
  withDbClient,
  withDbSession,
} from "../lib/db";

process.env.DATABASE_URL = "invalid";
delete process.env.POSTGRES_URL;

const SESSION_URL =
  "postgresql://postgres.project:secret@aws-0-ca-central-1.pooler.supabase.com:5432/postgres";
const TRANSACTION_URL =
  "postgresql://postgres.project:secret@aws-0-ca-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true";
const DIRECT_URL = "postgresql://postgres:secret@db.project.supabase.co:5432/postgres";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("connection port selects the statement_timeout strategy", () => {
  assert.equal(poolerModeFromConnectionString(SESSION_URL), "session");
  assert.equal(poolerModeFromConnectionString(DIRECT_URL), "session");
  assert.equal(poolerModeFromConnectionString(TRANSACTION_URL), "transaction");
  assert.equal(
    poolerModeFromConnectionString("postgres://postgres:secret@127.0.0.1:5432/postgres"),
    "session",
  );
});

test("production refuses a pool replacement", () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.throws(() => setDbTestHooks({ poolerMode: "transaction" }), /refused in production/);
  } finally {
    process.env.NODE_ENV = previous;
  }
  assert.equal(poolerModeFromConnectionString(SESSION_URL), "session");
});

test("transaction pooler keeps the timeout in the same transaction as the statement", async () => {
  const sql: string[] = [];
  const client = {
    async query(text: string) {
      sql.push(text);
      if (text.startsWith("SELECT fail")) throw new Error("canceling statement due to statement timeout");
      return { rows: [] };
    },
    release() {},
  };
  setDbTestHooks({ poolerMode: "transaction" });
  try {
    await withDbClient(client as unknown as PoolClient, async () => {
      await query("SELECT 1");
      await assert.rejects(() => query("SELECT fail"), /statement timeout/);
      await query("SELECT 2");
    });
  } finally {
    setDbTestHooks(null);
  }

  const begins = sql.filter((statement) => statement === "BEGIN");
  assert.equal(begins.length, 3);
  assert.equal(sql.filter((statement) => statement === "COMMIT").length, 2);
  assert.equal(sql.filter((statement) => statement === "ROLLBACK").length, 1);
  assert.equal(sql.filter((statement) => statement.startsWith("SET statement_timeout")).length, 0);
  assert.equal(sql.filter((statement) => statement.startsWith("SET LOCAL statement_timeout")).length, 3);
  const failAt = sql.indexOf("SELECT fail");
  assert.equal(sql[failAt + 1], "ROLLBACK");
  assert.equal(sql[failAt + 2], "BEGIN");
});

test("session mode does not leak a custom timeout onto the next statement", async () => {
  const sql: string[] = [];
  const client = {
    async query(text: string) {
      sql.push(text);
      return { rows: [] };
    },
    release() {},
  };
  setDbTestHooks({ poolerMode: "session" });
  try {
    await withDbClient(client as unknown as PoolClient, async () => {
      await query("SELECT 1");
      await query("SELECT short", [], { statementTimeoutMs: 1500 });
      await query("SELECT 2");
    });
  } finally {
    setDbTestHooks(null);
  }

  assert.deepEqual(sql, [
    "SET statement_timeout = 8000",
    "SELECT 1",
    "BEGIN",
    "SET LOCAL statement_timeout = 1500",
    "SELECT short",
    "COMMIT",
    "SELECT 2",
  ]);
});

test("concurrent sessions queue on one checkout and recover after an error", async () => {
  const sql: string[] = [];
  let connects = 0;
  let connectInFlight = 0;
  let maxConnects = 0;
  let queryInFlight = 0;
  let maxQueries = 0;
  let releases = 0;
  const client = {
    async query(text: string) {
      sql.push(text);
      queryInFlight += 1;
      maxQueries = Math.max(maxQueries, queryInFlight);
      await delay(20);
      queryInFlight -= 1;
      if (text.startsWith("SELECT boom")) throw new Error("boom");
      return { rows: [{ text }] };
    },
    release() {
      releases += 1;
    },
  };

  setDbTestHooks({
    poolerMode: "session",
    connect: async () => {
      connects += 1;
      connectInFlight += 1;
      maxConnects = Math.max(maxConnects, connectInFlight);
      await delay(15);
      connectInFlight -= 1;
      return client as unknown as PoolClient;
    },
  });

  const started = performance.now();
  let settled: PromiseSettledResult<unknown>[] = [];
  try {
    settled = await Promise.allSettled([
      withDbSession(async () => {
        const rows = await query<{ text: string }>("SELECT a");
        return rows[0]?.text;
      }),
      withDbSession(async () => {
        await query("SELECT boom");
        return "should-not-run";
      }),
      withDbSession(async () => {
        const rows = await query<{ text: string }>("SELECT c");
        return rows[0]?.text;
      }),
      query<{ text: string }>("SELECT d"),
    ]);
  } finally {
    setDbTestHooks(null);
  }
  const elapsedMs = performance.now() - started;

  assert.equal(settled[0]?.status, "fulfilled");
  assert.equal(settled[1]?.status, "rejected");
  assert.equal(settled[2]?.status, "fulfilled");
  assert.equal(settled[3]?.status, "fulfilled");
  if (settled[2]?.status === "fulfilled") assert.equal(settled[2].value, "SELECT c");
  if (settled[3]?.status === "fulfilled") {
    const rows = settled[3].value as { text: string }[];
    assert.equal(rows[0]?.text, "SELECT d");
  }
  assert.equal(maxConnects, 1);
  assert.equal(maxQueries, 1);
  assert.equal(connects, 4);
  assert.equal(releases, 4);
  assert.equal(sql.filter((statement) => statement.startsWith("SET statement_timeout")).length, 1);
  assert.ok(sql.includes("SELECT c"));
  assert.ok(sql.includes("SELECT d"));
  // Four serialized checkouts. Parallel overlap would finish near one checkout (~35ms)
  // and a connect-timeout pileup would approach 8000ms. This is a harness measurement.
  assert.ok(elapsedMs >= 120, `queue returned too fast (${elapsedMs.toFixed(1)}ms); work overlapped`);
  assert.ok(elapsedMs < 1_500, `queue latency ${elapsedMs.toFixed(1)}ms reached the connect timeout`);
  console.log(`[pool-queue] measured serialized elapsed ${elapsedMs.toFixed(1)}ms connects=${connects} maxConnects=${maxConnects}`);
});
