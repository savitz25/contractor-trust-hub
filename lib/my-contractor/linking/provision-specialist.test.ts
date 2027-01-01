import assert from "node:assert/strict";
import test from "node:test";

import {
  provisionSpecialist,
  type ProvisionDeps,
  type ProvisionLink,
} from "./provision-specialist";

type UserRow = { id: string; askSub: string };

function harness(options?: { linkFails?: boolean; deleteFails?: boolean }) {
  const users: UserRow[] = [];
  let link: ProvisionLink | null = null;
  let creates = 0;
  let held = false;
  const waiters: Array<() => void> = [];
  const deps: ProvisionDeps = {
    acquireLease: async () => {
      if (held) return "busy";
      held = true;
      return "acquired";
    },
    releaseLease: async () => {
      held = false;
      const next = waiters.shift();
      if (next) next();
    },
    findLink: async () => link,
    findProvisionedUser: async (askSub) => users.find((row) => row.askSub === askSub)?.id ?? null,
    createUser: async ({ askSub }) => {
      creates += 1;
      const id = `user-${creates}`;
      users.push({ id, askSub });
      return { id };
    },
    deleteUser: async (id) => {
      if (options?.deleteFails) throw new Error("delete_failed");
      const index = users.findIndex((row) => row.id === id);
      if (index >= 0) users.splice(index, 1);
    },
    linkAccount: async (askSub, contractorUserId) => {
      if (options?.linkFails) throw new Error("link_failed");
      if (!link) link = { contractorUserId, revokedAt: null };
      return { canonicalContractorUserId: link.contractorUserId };
    },
    delay: async () => {
      if (!held) return;
      await new Promise<void>((resolve) => waiters.push(resolve));
    },
  };
  return {
    deps,
    users: () => users,
    link: () => link,
    creates: () => creates,
    setLink: (value: ProvisionLink | null) => {
      link = value;
    },
  };
}

test("a crash between create and link reuses the stamped user", async () => {
  const crashed = harness({ linkFails: true, deleteFails: true });
  const first = await provisionSpecialist(crashed.deps, "ask-subject");
  assert.equal(first.ok, false);
  if (first.ok) return;
  assert.equal(first.compensatingDelete, "failed");
  assert.equal(crashed.users().length, 1);
  const recovered = harness();
  recovered.users().push(crashed.users()[0]);
  const second = await provisionSpecialist(
    {
      ...recovered.deps,
      findProvisionedUser: crashed.deps.findProvisionedUser,
      createUser: async () => {
        throw new Error("create_should_not_run");
      },
    },
    "ask-subject",
  );
  assert.deepEqual(second, { ok: true, contractorUserId: "user-1", created: false });
  assert.equal(recovered.users().filter((row) => row.askSub === "ask-subject").length, 1);
});

test("a permanent link failure deletes the user created in that call", async () => {
  const state = harness({ linkFails: true });
  const result = await provisionSpecialist(state.deps, "ask-subject");
  assert.deepEqual(result, { ok: false, reason: "PROVISION_FAILED" });
  assert.equal(state.users().length, 0);
  assert.equal(state.link(), null);
});

test("concurrent provisioning converges to one user", async () => {
  const state = harness();
  const [first, second] = await Promise.all([
    provisionSpecialist(state.deps, "ask-subject"),
    provisionSpecialist(state.deps, "ask-subject"),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(first.contractorUserId, second.contractorUserId);
  assert.equal(state.users().length, 1);
  assert.equal(state.creates(), 1);
});

test("an existing link does not create another user and a revoked link stops", async () => {
  const state = harness();
  const created = await provisionSpecialist(state.deps, "ask-subject");
  assert.equal(created.ok, true);
  const again = await provisionSpecialist(state.deps, "ask-subject");
  assert.equal(again.ok, true);
  if (!again.ok) return;
  assert.equal(again.created, false);
  assert.equal(state.creates(), 1);
  state.setLink({ contractorUserId: again.contractorUserId, revokedAt: "2026-12-20T00:00:00.000Z" });
  const blocked = await provisionSpecialist(state.deps, "ask-subject");
  assert.deepEqual(blocked, { ok: false, reason: "LINK_REVOKED" });
  assert.equal(state.creates(), 1);
});
