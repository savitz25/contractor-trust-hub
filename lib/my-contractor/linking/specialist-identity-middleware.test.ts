import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function matcherRegex(): RegExp {
  const source = readFileSync(join(ROOT, "proxy.ts"), "utf8");
  const match = source.match(/matcher:\s*\[[\s\S]*?"((?:\\"|[^"])*)"/);
  assert.ok(match?.[1], "proxy matcher string is present");
  assert.match(match[1], /api\/specialist-identity\(\?:\/\|\$\)/);
  const runtime = match[1].replace(/\\(.)/g, "$1");
  return new RegExp(`^${runtime}$`);
}

test("middleware matcher excludes specialist-identity and still covers other /api routes", () => {
  const re = matcherRegex();
  assert.equal(re.test("/api/specialist-identity"), false);
  assert.equal(re.test("/api/specialist-identity/consume"), false);
  assert.equal(re.test("/api/specialist-identity/revoke"), false);
  assert.equal(re.test("/api/specialist-identity/begin"), false);
  assert.equal(re.test("/api/specialist-identity/arrive"), false);
  assert.equal(re.test("/api/auth/me"), true);
  assert.equal(re.test("/account"), true);
  assert.equal(re.test("/my-contractor"), true);
  assert.equal(re.test("/_next/static/chunk.js"), false);
});
