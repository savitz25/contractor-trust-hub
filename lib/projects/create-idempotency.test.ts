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
import { createProjectOnServer, resetServerProjectCreates } from "./create-server";
import { createProject, listProjects } from "./store";
import { markIdentityCheckFinished } from "../my-contractor/plan-owner";
import { setMyContractorStorageIdentity } from "../my-contractor/storage";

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
  const other = createProject({ title: "Kitchen remodel", idempotencyKey: "create-key-002" });
  assert.notEqual(other.id, first.id);
  assert.equal(listProjects().length, 2);
});

test("server create returns the same project for a repeated idempotency key", () => {
  resetServerProjectCreates();
  const first = createProjectOnServer({ title: "Roof repair", idempotencyKey: "server-key-001" });
  const second = createProjectOnServer({ title: "Roof repair", idempotencyKey: "server-key-001" });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(second.replayed, true);
  assert.equal(second.project.id, first.project.id);
  const conflict = createProjectOnServer({ title: "Different title", idempotencyKey: "server-key-001" });
  assert.deepEqual(conflict, { ok: false, error: "idempotency_conflict" });
});

test("POST /api/projects dedupes a repeated client idempotency key", async () => {
  resetServerProjectCreates();
  const body = { title: "Deck rebuild", projectType: "general_contracting", idempotencyKey: "http-key-001" };
  const first = await POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "http-key-001" },
      body: JSON.stringify(body),
    }),
  );
  const second = await POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "http-key-001" },
      body: JSON.stringify(body),
    }),
  );
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const firstJson = (await first.json()) as { project: { id: string }; replayed: boolean };
  const secondJson = (await second.json()) as { project: { id: string }; replayed: boolean };
  assert.equal(firstJson.replayed, false);
  assert.equal(secondJson.replayed, true);
  assert.equal(secondJson.project.id, firstJson.project.id);

  const missing = await POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "No key" }),
    }),
  );
  assert.equal(missing.status, 400);
});
