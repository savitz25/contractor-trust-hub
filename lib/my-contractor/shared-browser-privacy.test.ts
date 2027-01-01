import assert from "node:assert/strict";
import test from "node:test";

const device = new Map<string, string>();
const session = new Map<string, string>();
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
g.sessionStorage = {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => {
    session.set(k, v);
  },
  removeItem: (k: string) => {
    session.delete(k);
  },
  clear: () => session.clear(),
};
g.Event = Event;

import { saveContractor, listSavedContractors, SAVED_STORAGE_KEY } from "../saved/store";
import { createProject, listProjects, PROJECTS_KEY } from "../projects/store";
import { handleContractorAuthIdentity } from "./account-tab";
import { accountProjectsKey, accountSavedKey, clearAccountPartition } from "./device-partition";
import { markIdentityCheckFinished } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import { setMyContractorStorageIdentity } from "./storage";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

function reset() {
  device.clear();
  session.clear();
  clearPendingWrites();
  setMyContractorStorageIdentity(null);
  markIdentityCheckFinished();
}

test("sign-out hides account research and keeps unclaimed guest research", () => {
  reset();
  handleContractorAuthIdentity(null);
  saveContractor({ slug: "guest-roofing", name: "Guest Roofing" });
  handleContractorAuthIdentity(ACCOUNT_A);
  assert.equal(listSavedContractors().some((row) => row.slug === "guest-roofing"), true);
  saveContractor({ slug: "account-a-plumbing", name: "Account A Plumbing" });
  handleContractorAuthIdentity(null);
  assert.equal(listSavedContractors().some((row) => row.slug === "account-a-plumbing"), false);
  assert.equal(listSavedContractors().some((row) => row.slug === "guest-roofing"), false);
  assert.match(device.get(accountSavedKey(ACCOUNT_A)) ?? "", /account-a-plumbing/);
  saveContractor({ slug: "later-guest", name: "Later Guest" });
  assert.equal(listSavedContractors().some((row) => row.slug === "later-guest"), true);
  assert.equal(listSavedContractors().some((row) => row.slug === "account-a-plumbing"), false);
});

test("account B on the same browser sees none of account A", () => {
  reset();
  handleContractorAuthIdentity(ACCOUNT_A);
  saveContractor({ slug: "account-a-only", name: "Account A Only" });
  createProject({ title: "A private project" });
  handleContractorAuthIdentity(null);
  handleContractorAuthIdentity(ACCOUNT_B);
  assert.equal(listSavedContractors().some((row) => row.slug === "account-a-only"), false);
  assert.equal(listProjects().some((row) => row.title === "A private project"), false);
  assert.equal((device.get(accountSavedKey(ACCOUNT_B)) ?? "").includes("account-a-only"), false);
  assert.equal((device.get(accountProjectsKey(ACCOUNT_B)) ?? "").includes("A private project"), false);
  assert.match(device.get(accountSavedKey(ACCOUNT_A)) ?? "", /account-a-only/);
});

test("guest snapshot claimed by A is not imported by B", () => {
  reset();
  handleContractorAuthIdentity(null);
  device.set(`${SAVED_STORAGE_KEY}:owner`, "guest");
  device.set(`${PROJECTS_KEY}:owner`, "guest");
  saveContractor({ slug: "claimed-guest", name: "Claimed Guest" });
  handleContractorAuthIdentity(ACCOUNT_A);
  assert.equal(listSavedContractors().some((row) => row.slug === "claimed-guest"), true);
  assert.equal(device.get(SAVED_STORAGE_KEY), undefined);
  handleContractorAuthIdentity(null);
  handleContractorAuthIdentity(ACCOUNT_B);
  assert.equal(listSavedContractors().some((row) => row.slug === "claimed-guest"), false);
  assert.equal((device.get(SAVED_STORAGE_KEY) ?? "").includes("claimed-guest"), false);
});

test("an email is rejected as an account partition", () => {
  reset();
  assert.throws(() => accountSavedKey("person@example.com"), /partition_rejected/);
  handleContractorAuthIdentity("person@example.com");
  saveContractor({ slug: "guest-after-email", name: "Guest After Email" });
  assert.equal(device.get(SAVED_STORAGE_KEY)?.includes("guest-after-email"), true);
});

test("deleting account B leaves account A research in place", () => {
  reset();
  handleContractorAuthIdentity(ACCOUNT_A);
  saveContractor({ slug: "keep-a", name: "Keep A" });
  handleContractorAuthIdentity(ACCOUNT_B);
  saveContractor({ slug: "drop-b", name: "Drop B" });
  clearAccountPartition(localStorage, ACCOUNT_B);
  assert.match(device.get(accountSavedKey(ACCOUNT_A)) ?? "", /keep-a/);
  assert.equal(device.get(accountSavedKey(ACCOUNT_B)), undefined);
});
