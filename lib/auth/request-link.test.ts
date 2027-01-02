import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as site from "../site";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const token = "synthetic-secret-sign-in-token";
const magicUrl = site.absoluteUrl("/api/auth/verify?token=" + token);

type Mode = "missing" | "non2xx" | "throw" | "success";
type EmailResult = { sent: boolean; preview?: string };

function setup(mode: Mode, env: Record<string, string | undefined>, status = 503) {
  const logs: unknown[][] = [];
  const created: string[] = [];
  let calls = 0;
  const testEnv = { ...env, RESEND_API_KEY: mode === "missing" ? undefined : "test-key" };
  const log = (...args: unknown[]) => { logs.push(args); };
  const cache = new Map<string, { exports: any }>();
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth/session": {
      createMagicLink: async (email: string) => {
        created.push(email);
        return { token };
      },
    },
    "@/lib/site": site,
  };

  const fetchMock = async (url: unknown) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    calls++;
    if (mode === "throw") throw new Error("Synthetic network failure");
    if (mode === "non2xx") return new Response("Provider rejected request", { status });
    return new Response("{}", { status: 200 });
  };

  function load(name: string): any {
    if (name in mocks) return mocks[name];
    if (name.startsWith("node:")) return require(name);
    const file = name.startsWith("@/")
      ? path.join(root, name.slice(2))
      : name;
    const resolved = file.endsWith(".ts") ? file : file + ".ts";
    if (cache.has(resolved)) return cache.get(resolved)!.exports;
    const mod = { exports: {} };
    cache.set(resolved, mod);
    const source = ts.transpileModule(readFileSync(resolved, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
    }).outputText;
    const localRequire = (dep: string) =>
      dep.startsWith(".") ? load(path.resolve(path.dirname(resolved), dep)) : load(dep);
    runInNewContext(source, {
      module: mod,
      exports: mod.exports,
      require: localRequire,
      process: { env: testEnv },
      fetch: fetchMock,
      console: { log, info: log, warn: log, error: log },
      Date,
      Map,
      URL,
      encodeURIComponent,
    }, { filename: resolved });
    return mod.exports;
  }

  const email = load("@/lib/auth/email") as {
    sendMagicLinkEmail: (opts: { to: string; magicUrl: string }) => Promise<EmailResult>;
  };
  const route = load(path.join(root, "app/api/auth/request-link/route.ts")) as {
    POST: (request: Request) => Promise<Response>;
  };
  async function post(address = "person@example.com", ip = "203.0.113.1") {
    const res = await route.POST(new Request("https://www.contractortrusthub.com/api/auth/request-link", {
      method: "POST",
      headers: { "content-type": "application/json", "x-vercel-forwarded-for": ip },
      body: JSON.stringify({ email: address }),
    }));
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  }
  return { email, post, logs, created, calls: () => calls };
}

function plain(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function assertPrivate(value: unknown) {
  const text = JSON.stringify(value);
  assert.equal(text.includes(token), false, text);
  assert.equal(text.includes("/api/auth/verify"), false, text);
  assert.equal(text.includes("previewUrl"), false, text);
}

const environments: Record<string, string | undefined>[] = [
  { NODE_ENV: "production", VERCEL_ENV: "production" },
  { NODE_ENV: "production", VERCEL_ENV: "preview" },
  { NODE_ENV: "development", VERCEL_ENV: "production" },
  { NODE_ENV: "development", VERCEL_ENV: "preview" },
  { NODE_ENV: "test", VERCEL_ENV: undefined },
];

for (const env of environments) {
  const label = "NODE_ENV=" + env.NODE_ENV + " VERCEL_ENV=" + (env.VERCEL_ENV ?? "unset");
  for (const mode of ["missing", "non2xx", "throw"] as Mode[]) {
    test(mode + " never returns or logs a sign-in link (" + label + ")", async () => {
      const statuses = mode === "non2xx" ? [401, 403, 422, 429, 500] : [503];
      for (const status of statuses) {
        const h = setup(mode, env, status);
        const sent = await h.email.sendMagicLinkEmail({ to: "person@example.com", magicUrl });
        assert.deepEqual(plain(sent), { sent: false });
        const first = await h.post("person@example.com");
        const second = await h.post("another@example.com");
        assert.equal(first.status, 200);
        assert.equal(first.json.ok, true);
        assert.deepEqual(Object.keys(first.json).sort(), ["message", "ok"]);
        assert.equal(second.status, first.status);
        assert.equal(second.text, first.text);
        const success = await setup("success", env).post();
        assert.equal(first.status, success.status);
        assert.equal(first.text, success.text);
        assert.deepEqual(h.created, ["person@example.com", "another@example.com"]);
        assert.equal(h.calls(), mode === "missing" ? 0 : 3);
        assertPrivate({ sent, first, second, logs: h.logs });
      }
    });
  }

  test("successful delivery still sends the email (" + label + ")", async () => {
    const h = setup("success", env);
    const sent = await h.email.sendMagicLinkEmail({ to: "person@example.com", magicUrl });
    assert.deepEqual(plain(sent), { sent: true });
    const res = await h.post();
    assert.equal(res.status, 200);
    assert.equal(h.calls(), 2);
    assertPrivate(res);
  });
}

test("limits requests per normalized email", async () => {
  const h = setup("success", environments[0]);
  const responses = [];
  for (let i = 0; i < 6; i++) {
    responses.push(await h.post(i === 5 ? " PERSON@example.com " : "person@example.com", "203.0.113." + (i + 1)));
  }
  assert.equal(h.created.length, 5);
  assert.equal(h.calls(), 5);
  assert.deepEqual(responses[5], responses[0]);
  await h.post("other@example.com", "203.0.113.20");
  assert.equal(h.created.length, 6);
});

test("limits requests per IP", async () => {
  const h = setup("success", environments[0]);
  for (let i = 0; i < 21; i++) {
    const res = await h.post("person" + i + "@example.com", "203.0.113.1");
    assert.equal(res.status, 200);
  }
  assert.equal(h.created.length, 20);
  await h.post("different@example.com", "203.0.113.2");
  assert.equal(h.created.length, 21);
});

test("rate limits expire after the window", async t => {
  const h = setup("success", environments[0]);
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  for (let i = 0; i < 6; i++) await h.post();
  assert.equal(h.created.length, 5);
  now += 15 * 60 * 1000;
  await h.post();
  assert.equal(h.created.length, 6);
});

test("account page does not display a preview sign-in link", () => {
  const source = readFileSync(path.join(root, "components/account/AccountClient.tsx"), "utf8");
  assert.equal(source.includes("previewUrl"), false);
});
