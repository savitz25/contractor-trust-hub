import assert from "node:assert/strict";
import test from "node:test";

const device = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.window = Object.assign(new EventTarget(), {});
g.localStorage = {
  getItem: (k: string) => device.get(k) ?? null,
  setItem: (k: string, v: string) => {
    device.set(k, v);
  },
  removeItem: (k: string) => {
    device.delete(k);
  },
  clear: () => device.clear(),
};
g.Event = Event;

import { POST } from "../../app/api/projects/route";
import { createProjectAttempt, createProjectOnce } from "./create-client";
import {
  PROJECT_CREATE_MAX_ENTRIES,
  PROJECT_CREATE_TTL_MS,
  createSignedInProjectId,
  resetServerProjectCreates,
  serverProjectCreateCount,
} from "./create-server";
import { createProject, listProjects } from "./store";
import { markIdentityCheckFinished } from "../my-contractor/plan-owner";
import { setMyContractorStorageIdentity } from "../my-contractor/storage";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";

function resetGuest() {
  device.clear();
  setMyContractorStorageIdentity(null);
  markIdentityCheckFinished();
}

test("guest storage inserts a project once per idempotency key", () => {
  resetGuest();
  const first = createProject({ title: "Roof repair", idempotencyKey: "create-key-001" });
  const second = createProject({ title: "Roof repair", idempotencyKey: "create-key-001" });
  assert.equal(second.id, first.id);
  assert.equal(listProjects().filter((row) => row.title === "Roof repair").length, 1);
});

test("guest project creation makes zero network requests", async () => {
  resetGuest();
  let calls = 0;
  const fetchFn = (async () => {
    calls += 1;
    throw new Error("guest create must not call the network");
  }) as typeof fetch;
  const project = await createProjectAttempt({
    signedIn: false,
    input: { title: "Guest roof", idempotencyKey: "guest-key-001" },
    fetchFn,
  });
  assert.equal(calls, 0);
  assert.equal(project.title, "Guest roof");
  assert.equal(listProjects().length, 1);
});

test("guest double-click still creates one project", async () => {
  resetGuest();
  let calls = 0;
  const fetchFn = (async () => {
    calls += 1;
    throw new Error("guest create must not call the network");
  }) as typeof fetch;
  const lock = { current: false };
  const input = { title: "Double click roof", idempotencyKey: "guest-dbl-001" };
  const first = createProjectOnce(lock, { signedIn: false, input, fetchFn });
  const second = createProjectOnce(lock, { signedIn: false, input, fetchFn });
  const [created, ignored] = await Promise.all([first, second]);
  assert.equal(calls, 0);
  assert.ok(created);
  assert.equal(ignored, null);
  assert.equal(listProjects().filter((row) => row.title === "Double click roof").length, 1);
});

test("signed-in repeated key returns the same project id", () => {
  resetServerProjectCreates();
  const first = createSignedInProjectId({ userId: ACCOUNT, idempotencyKey: "signed-key-001" });
  const second = createSignedInProjectId({ userId: ACCOUNT, idempotencyKey: "signed-key-001" });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(second.replayed, true);
  assert.equal(second.projectId, first.projectId);
  const otherUser = createSignedInProjectId({
    userId: "22222222-2222-4222-8222-222222222222",
    idempotencyKey: "signed-key-001",
  });
  assert.equal(otherUser.ok, true);
  if (!otherUser.ok) return;
  assert.notEqual(otherUser.projectId, first.projectId);
});

test("signed-in idempotency entries expire after the TTL", () => {
  resetServerProjectCreates();
  const start = 1_700_000_000_000;
  const first = createSignedInProjectId({
    userId: ACCOUNT,
    idempotencyKey: "ttl-key-001",
    now: start,
  });
  const expired = createSignedInProjectId({
    userId: ACCOUNT,
    idempotencyKey: "ttl-key-001",
    now: start + PROJECT_CREATE_TTL_MS,
  });
  assert.equal(first.ok && expired.ok, true);
  if (!first.ok || !expired.ok) return;
  assert.equal(expired.replayed, false);
  assert.notEqual(expired.projectId, first.projectId);
});

test("signed-in idempotency store evicts when it exceeds the size bound", () => {
  resetServerProjectCreates();
  const maxEntries = 3;
  const ids: string[] = [];
  for (let i = 0; i < maxEntries + 1; i += 1) {
    const result = createSignedInProjectId({
      userId: ACCOUNT,
      idempotencyKey: `bound-key-00${i}`,
      maxEntries,
      now: 1_700_000_000_000 + i,
    });
    assert.equal(result.ok, true);
    if (result.ok) ids.push(result.projectId);
  }
  assert.equal(serverProjectCreateCount(), maxEntries);
  const replayOldest = createSignedInProjectId({
    userId: ACCOUNT,
    idempotencyKey: "bound-key-000",
    maxEntries,
    now: 1_700_000_000_010,
  });
  assert.equal(replayOldest.ok, true);
  if (!replayOldest.ok) return;
  assert.equal(replayOldest.replayed, false);
  assert.notEqual(replayOldest.projectId, ids[0]);
  assert.equal(PROJECT_CREATE_MAX_ENTRIES > 0, true);
});

test("POST /api/projects rejects a guest and stores nothing", async () => {
  resetServerProjectCreates();
  const response = await POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "guest-http-001" },
      body: JSON.stringify({
        title: "Should not leave the device",
        address: "123 Private St",
        idempotencyKey: "guest-http-001",
      }),
    }),
  );
  assert.equal(response.status, 401);
  assert.equal(serverProjectCreateCount(), 0);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");

  const nullBody = await POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "null",
    }),
  );
  assert.equal(nullBody.status, 401);
  assert.equal(serverProjectCreateCount(), 0);
});
