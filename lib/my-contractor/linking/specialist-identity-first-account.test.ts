/**
 * Disposable local PostgreSQL only. This file never reads a hosted URL and
 * never applies the drafts outside the cluster it starts and deletes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import pg from "pg";

import { provisionSpecialist, type ProvisionDeps } from "./provision-specialist";

const PORT = 55432;
const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const IDENTITY = "schema/drafts/contractor-ask-linking-identity-NOT-APPLIED.sql";
const GATE = "schema/drafts/contractor-ask-linking-gate3-NOT-APPLIED.sql";
const PRIOR_GATE = "c777fe049d3696362d7402eeaa5d081b0e464d1a";

const BOOTSTRAP = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  email text,
  deleted_at timestamptz,
  raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid,
  revoked boolean
);
CREATE TABLE IF NOT EXISTS auth.sessions (
  id uuid PRIMARY KEY,
  user_id uuid
);
CREATE TABLE IF NOT EXISTS public.my_contractor_workspaces (
  user_id uuid PRIMARY KEY,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);
`;

const SERVICE_GRANTS = `
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.consumer_identity_links,
  public.consumed_assertions,
  public.mth_provision_leases,
  public.consumer_identity_tombstones,
  public.consumer_identity_tombstone_assertions
TO service_role;
`;

type PgClient = pg.Client;

function pgName(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function dirHasPostgres(dir: string): boolean {
  return existsSync(join(dir, pgName("initdb"))) && existsSync(join(dir, pgName("pg_ctl")));
}

function locatePostgresBin(): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (dir && dirHasPostgres(dir)) return dir;
  }
  if (process.platform !== "win32") {
    try {
      if (existsSync("/usr/lib/postgresql")) {
        for (const version of readdirSync("/usr/lib/postgresql").sort().reverse()) {
          const dir = `/usr/lib/postgresql/${version}/bin`;
          if (dirHasPostgres(dir)) return dir;
        }
      }
    } catch {
      // No Debian/Ubuntu clustered layout.
    }
    for (const version of ["17", "16", "15"]) {
      for (const dir of [
        `/usr/pgsql-${version}/bin`,
        `/opt/homebrew/opt/postgresql@${version}/bin`,
        `/usr/local/opt/postgresql@${version}/bin`,
      ]) {
        if (dirHasPostgres(dir)) return dir;
      }
    }
    for (const dir of ["/opt/homebrew/opt/postgresql/bin", "/usr/local/opt/postgresql/bin"]) {
      if (dirHasPostgres(dir)) return dir;
    }
  }
  for (const version of ["17", "16", "15"]) {
    const dir = `C:\\Program Files\\PostgreSQL\\${version}\\bin`;
    if (dirHasPostgres(dir)) return dir;
  }
  return null;
}

const POSTGRES_BIN = locatePostgresBin();
const POSTGRES_SKIP = POSTGRES_BIN
  ? false
  : "local postgres binaries not found on PATH, /usr/lib/postgresql/*/bin, or C:\\Program Files\\PostgreSQL";

function localEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/supabase|database|postgres|pgpassword|pghost|pgport|service_role|vercel/i.test(key))
      delete env[key];
  }
  return env;
}

function run(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString("utf8");
    });
    child.stdout?.on("data", () => undefined);
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${args[0] ?? bin} exited ${code}: ${stderr}`));
    });
  });
}

function connect(database: string, socketDir: string | null): PgClient {
  return new pg.Client({
    host: socketDir ?? "127.0.0.1",
    port: PORT,
    user: "postgres",
    database,
    connectionTimeoutMillis: 8000,
  });
}

async function apply(client: PgClient, sql: string): Promise<void> {
  await client.query(sql);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function rejects(
  runQuery: () => Promise<unknown>,
  check: (error: { code?: string; message?: string }) => boolean,
): Promise<void> {
  try {
    await runQuery();
  } catch (error) {
    assert.equal(check(error as { code?: string; message?: string }), true);
    return;
  }
  assert.fail("expected query to fail");
}

function specialistDeps(service: PgClient, admin: PgClient, email: string): ProvisionDeps {
  let held: { askSub: string; token: string } | null = null;
  let adminChain = Promise.resolve();
  const withAdmin = <T>(work: () => Promise<T>): Promise<T> => {
    const runAdmin = adminChain.then(work, work);
    adminChain = runAdmin.then(
      () => undefined,
      () => undefined,
    );
    return runAdmin;
  };
  return {
    acquireLease: async (askSub) => {
      const token = randomUUID();
      const result = await service.query(
        "SELECT public.mth_acquire_provision_lease($1, $2, 30) AS ok",
        [askSub, token],
      );
      if (result.rows[0].ok !== true) return "busy";
      held = { askSub, token };
      return "acquired";
    },
    releaseLease: async (askSub) => {
      if (!held || held.askSub !== askSub) return;
      await service.query(
        "DELETE FROM public.mth_provision_leases WHERE ask_sub = $1 AND lease_token = $2",
        [askSub, held.token],
      );
      held = null;
    },
    findLink: async (askSub) => {
      const result = await service.query(
        "SELECT contractor_user_id, revoked_at FROM public.consumer_identity_links WHERE ask_sub = $1",
        [askSub],
      );
      if (result.rowCount === 0) return null;
      return {
        contractorUserId: String(result.rows[0].contractor_user_id),
        revokedAt: result.rows[0].revoked_at == null ? null : String(result.rows[0].revoked_at),
      };
    },
    findProvisionedUser: async (askSub) => {
      const result = await service.query(
        "SELECT public.mth_find_provisioned_user_by_ask_sub($1) AS id",
        [askSub],
      );
      return result.rows[0].id == null ? null : String(result.rows[0].id);
    },
    createUser: async ({ askSub }) =>
      withAdmin(async () => {
        const collision = await service.query("SELECT public.mth_auth_email_exists($1) AS exists", [
          email,
        ]);
        if (collision.rows[0].exists === true) throw new Error("existing_contractor_account");
        const id = randomUUID();
        await admin.query(
          "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3::jsonb)",
          [id, email, JSON.stringify({ mth_provision_ask_sub: askSub })],
        );
        return { id };
      }),
    deleteUser: async (id) =>
      withAdmin(async () => {
        await admin.query("DELETE FROM auth.users WHERE id = $1", [id]);
      }),
    linkAccount: async (askSub, contractorUserId) => {
      const result = await service.query(
        "SELECT public.mth_link_new_specialist_account($1, $2, now()) AS id",
        [askSub, contractorUserId],
      );
      return { canonicalContractorUserId: String(result.rows[0].id) };
    },
    delay: () => new Promise((resolve) => setTimeout(resolve, 40)),
  };
}

test(
  "first-time continuation satisfies the real identity constraints on disposable local postgres",
  { timeout: 180_000, skip: POSTGRES_SKIP },
  async () => {
    const bin = POSTGRES_BIN;
    if (!bin) return;
    const env = localEnv();
    const dataDir = mkdtempSync(join(tmpdir(), "mth-gate4-"));
    const socketDir = process.platform === "win32" ? null : dataDir;
    const clients: PgClient[] = [];
    let started = false;
    const open = async (database: string) => {
      const client = connect(database, socketDir);
      clients.push(client);
      await client.connect();
      await client.query("SET statement_timeout = '20s'");
      await client.query("SET lock_timeout = '5s'");
      return client;
    };
    try {
      await run(
        join(bin, pgName("initdb")),
        ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"],
        env,
      );
      writeFileSync(
        join(dataDir, "pg_hba.conf"),
        [
          "local all all trust",
          "host all all 127.0.0.1/32 trust",
          "host all all ::1/128 trust",
        ].join("\n") + "\n",
      );
      const listen = socketDir ? `-p ${PORT} -k "${socketDir}"` : `-p ${PORT} -h 127.0.0.1`;
      await run(
        join(bin, pgName("pg_ctl")),
        ["-D", dataDir, "-l", join(dataDir, "server.log"), "-w", "-t", "30", "start", "-o", listen],
        env,
      );
      started = true;

      const adminDb = await open("postgres");
      await adminDb.query(`
      DO $roles$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
      END
      $roles$
    `);
      await adminDb.query("ALTER ROLE service_role BYPASSRLS");
      await adminDb.query("DROP DATABASE IF EXISTS mth_gate4_fresh WITH (FORCE)");
      await adminDb.query("DROP DATABASE IF EXISTS mth_gate4_overlay WITH (FORCE)");
      await adminDb.query("CREATE DATABASE mth_gate4_fresh");
      await adminDb.query("CREATE DATABASE mth_gate4_overlay");

      const identitySql = readFileSync(join(REPO, IDENTITY), "utf8");
      const gateSql = readFileSync(join(REPO, GATE), "utf8");
      let priorSql: string | null = null;
      try {
        priorSql = execFileSync("git", ["show", `${PRIOR_GATE}:${GATE}`], {
          cwd: REPO,
          encoding: "utf8",
        });
      } catch {
        priorSql = null;
      }

      const fresh = await open("mth_gate4_fresh");
      await apply(fresh, BOOTSTRAP);
      await apply(fresh, identitySql);
      await apply(fresh, gateSql);
      await apply(fresh, SERVICE_GRANTS);

      const privilege = await fresh.query(
        "SELECT has_table_privilege('service_role', 'auth.users', 'SELECT') AS allowed",
      );
      assert.equal(privilege.rows[0].allowed, false);
      const authenticatedHelper = await fresh.query(
        "SELECT has_function_privilege('authenticated', 'public.mth_auth_email_exists(text)', 'EXECUTE') AS allowed",
      );
      assert.equal(authenticatedHelper.rows[0].allowed, false);
      const fk = await fresh.query(
        "SELECT confdeltype FROM pg_constraint WHERE conname = 'consumer_identity_links_contractor_user_id_fkey'",
      );
      assert.equal(fk.rows[0].confdeltype, "r");
      const tombstoneFk = await fresh.query(`
      SELECT count(*)::int AS n
      FROM pg_constraint c
      JOIN pg_class rel ON rel.oid = c.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE nsp.nspname = 'public' AND rel.relname = 'consumer_identity_tombstones' AND c.contype = 'f'
    `);
      assert.equal(tombstoneFk.rows[0].n, 0);

      const serviceA = await open("mth_gate4_fresh");
      const serviceB = await open("mth_gate4_fresh");
      await serviceA.query("SET ROLE service_role");
      await serviceB.query("SET ROLE service_role");
      await rejects(
        () => serviceA.query("SELECT id FROM auth.users"),
        (error) => error.code === "42501",
      );

      const existingId = randomUUID();
      const deletedId = randomUUID();
      await fresh.query("INSERT INTO auth.users (id, email) VALUES ($1, 'Taken@Example.com')", [
        existingId,
      ]);
      await fresh.query(
        "INSERT INTO auth.users (id, email, deleted_at) VALUES ($1, 'gone@example.com', now())",
        [deletedId],
      );
      const taken = await serviceA.query(
        "SELECT public.mth_auth_email_exists('taken@example.com') AS exists",
      );
      const gone = await serviceA.query(
        "SELECT public.mth_auth_email_exists('gone@example.com') AS exists",
      );
      assert.equal(taken.rows[0].exists, true);
      assert.equal(gone.rows[0].exists, false);
      const takenLinks = await serviceA.query(
        "SELECT count(*)::int AS n FROM public.consumer_identity_links WHERE contractor_user_id = $1",
        [existingId],
      );
      assert.equal(takenLinks.rows[0].n, 0);

      await rejects(
        () =>
          serviceA.query(
            "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ('jti-orphan', 'ask-orphan', 'https://www.contractortrusthub.com', now() + interval '1 minute')",
          ),
        (error) => error.code === "23503",
      );

      const askSub = "ask-concurrent";
      const [first, second] = await Promise.all([
        provisionSpecialist(specialistDeps(serviceA, fresh, "concurrent@example.com"), askSub),
        provisionSpecialist(specialistDeps(serviceB, fresh, "concurrent@example.com"), askSub),
      ]);
      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      if (!first.ok || !second.ok) return;
      assert.equal(first.contractorUserId, second.contractorUserId);
      assert.equal([first.created, second.created].filter(Boolean).length, 1);
      const accounts = await fresh.query(
        "SELECT count(*)::int AS n FROM auth.users WHERE raw_app_meta_data->>'mth_provision_ask_sub' = $1",
        [askSub],
      );
      const links = await fresh.query(
        "SELECT count(*)::int AS n FROM public.consumer_identity_links WHERE ask_sub = $1",
        [askSub],
      );
      assert.equal(accounts.rows[0].n, 1);
      assert.equal(links.rows[0].n, 1);
      await serviceA.query(
        "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ($1, $2, 'https://www.contractortrusthub.com', now() + interval '1 minute')",
        ["jti-concurrent-a", askSub],
      );
      await serviceA.query(
        "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ($1, $2, 'https://www.contractortrusthub.com', now() + interval '1 minute')",
        ["jti-concurrent-b", askSub],
      );
      await rejects(
        () =>
          serviceA.query(
            "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ('jti-concurrent-a', $1, 'https://www.contractortrusthub.com', now() + interval '1 minute')",
            [askSub],
          ),
        (error) => error.code === "23505",
      );
      const stillOne = await fresh.query(
        "SELECT count(*)::int AS n FROM public.consumer_identity_links WHERE contractor_user_id = $1",
        [existingId],
      );
      assert.equal(stillOne.rows[0].n, 0);

      const tombstone = await serviceA.query(
        "SELECT public.mth_tombstone_linked_identity($1, now()) AS ask_sub",
        [first.contractorUserId],
      );
      assert.equal(tombstone.rows[0].ask_sub, askSub);
      await rejects(
        () =>
          serviceA.query(
            "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ('jti-after-tombstone', $1, 'https://www.contractortrusthub.com', now() + interval '1 minute')",
            [askSub],
          ),
        (error) => messageOf(error).includes("identity_replay_refused"),
      );
      await rejects(
        () =>
          serviceA.query("SELECT public.mth_link_new_specialist_account($1, $2, now())", [
            askSub,
            first.contractorUserId,
          ]),
        (error) => messageOf(error).includes("LINK_REVOKED"),
      );

      const revokedId = randomUUID();
      await fresh.query(
        "INSERT INTO auth.users (id, email) VALUES ($1, 'revoked-person@example.com')",
        [revokedId],
      );
      await serviceA.query(
        "SELECT public.mth_link_new_specialist_account('ask-revoked', $1, now())",
        [revokedId],
      );
      await fresh.query(
        "UPDATE public.consumer_identity_links SET revoked_at = now() WHERE ask_sub = 'ask-revoked'",
      );
      await rejects(
        () =>
          serviceA.query(
            "SELECT public.mth_link_new_specialist_account('ask-revoked', $1, now())",
            [revokedId],
          ),
        (error) => messageOf(error).includes("LINK_REVOKED"),
      );

      if (priorSql) {
        const overlay = await open("mth_gate4_overlay");
        await apply(overlay, BOOTSTRAP);
        await apply(overlay, identitySql);
        await apply(overlay, priorSql);
        await apply(overlay, gateSql);
        await apply(overlay, gateSql);
        await apply(overlay, SERVICE_GRANTS);
        const overlayFk = await overlay.query(
          "SELECT confdeltype FROM pg_constraint WHERE conname = 'consumer_identity_links_contractor_user_id_fkey'",
        );
        assert.equal(overlayFk.rows[0].confdeltype, "r");
        const overlayService = await open("mth_gate4_overlay");
        await overlayService.query("SET ROLE service_role");
        const absent = await overlayService.query(
          "SELECT public.mth_auth_email_exists('nobody@example.com') AS exists",
        );
        assert.equal(absent.rows[0].exists, false);
        const overlayUser = randomUUID();
        await overlay.query(
          "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, 'overlay@example.com', $2::jsonb)",
          [overlayUser, JSON.stringify({ mth_provision_ask_sub: "ask-overlay" })],
        );
        const linked = await overlayService.query(
          "SELECT public.mth_link_new_specialist_account('ask-overlay', $1, now()) AS id",
          [overlayUser],
        );
        assert.equal(linked.rows[0].id, overlayUser);
        await overlayService.query(
          "INSERT INTO public.consumed_assertions (jti, ask_sub, audience, expires_at) VALUES ('jti-overlay', 'ask-overlay', 'https://www.contractortrusthub.com', now() + interval '1 minute')",
        );
        const overlayLinks = await overlay.query(
          "SELECT count(*)::int AS n FROM public.consumer_identity_links",
        );
        assert.equal(overlayLinks.rows[0].n, 1);
      }
    } finally {
      await Promise.all(
        clients.map(async (client) => {
          try {
            await client.end();
          } catch {
            // The cluster is about to stop.
          }
        }),
      );
      if (started) {
        spawnSync(join(bin, pgName("pg_ctl")), ["-D", dataDir, "-m", "fast", "-w", "stop"], {
          env,
          stdio: "ignore",
        });
      }
      rmSync(dataDir, { recursive: true, force: true });
    }
  },
);

test("missing local postgres binaries skip with an explicit locator reason", () => {
  assert.equal(POSTGRES_SKIP === false || typeof POSTGRES_SKIP === "string", true);
  if (typeof POSTGRES_SKIP === "string") {
    assert.match(POSTGRES_SKIP, /PATH/);
    assert.match(POSTGRES_SKIP, /usr\/lib\/postgresql/);
    assert.equal(POSTGRES_SKIP.includes("local_postgres_bin_missing"), false);
  }
});
