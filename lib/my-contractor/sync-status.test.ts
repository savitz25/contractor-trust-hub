import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { syncStatusFromPull, syncStatusFromPush, workspaceStorageCopy } from "./sync-status";

test("pull maps only confirmed cloud results to synced", () => {
  assert.equal(syncStatusFromPull("applied_remote"), "synced");
  assert.equal(syncStatusFromPull("pushed_local"), "synced");
  assert.equal(syncStatusFromPull("empty"), "synced");
  assert.equal(syncStatusFromPull("kept_local"), "local_only");
  assert.equal(syncStatusFromPull("skipped"), "local_only");
  assert.equal(syncStatusFromPull("error"), "error");
});

test("push is synced only after the write confirms", () => {
  assert.equal(syncStatusFromPush("ok"), "synced");
  assert.equal(syncStatusFromPush("skipped"), "local_only");
  assert.equal(syncStatusFromPush("error"), "error");
});

test("user-facing storage copy hides internal sync codes", () => {
  assert.equal(workspaceStorageCopy("local_only", false), "Saved on this device only.");
  assert.equal(workspaceStorageCopy("synced", true), "Saved to your account.");
  assert.equal(workspaceStorageCopy("local_only", true), "Saved on this device only.");
  assert.equal(workspaceStorageCopy("error", true), "Saved on this device only. Account sync did not complete.");
  const hq = readFileSync(new URL("../../components/my-contractor/guest-contractor-hq.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(hq, /workspace table is missing/);
  assert.doesNotMatch(hq, /Sync status:/);
  assert.doesNotMatch(hq, /local_only/);
  assert.match(hq, /Save to your account/);
});

test("provider waits for the cloud push before marking synced", () => {
  const provider = readFileSync(new URL("../../components/my-contractor/my-contractor-provider.tsx", import.meta.url), "utf8");
  assert.match(provider, /syncStatus: "syncing"/);
  assert.match(provider, /syncStatusFromPush/);
  assert.match(provider, /syncStatusFromPull/);
  assert.doesNotMatch(provider, /syncStatus: prev\.syncStatus === "error" \? "error" : "synced"/);
  assert.doesNotMatch(
    provider,
    /result === "error" \? "error" : result === "skipped" \? "local_only" : "synced"/,
  );
});
