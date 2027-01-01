/**
 * Holds Save and Project writes while the auth check is pending.
 * A fresh tab has no account partition until getUser() returns. Those writes
 * must not land on the shared guest keys.
 */

import type { SavedContractor } from "@/lib/saved/store";
import type { ProjectsStore } from "@/lib/projects/types";
import type { HomePassport } from "@/lib/passport/types";
import { activeAccountPartition } from "@/lib/my-contractor/device-partition";
import { identityCheckPending } from "@/lib/my-contractor/plan-owner";

let pendingSaved: SavedContractor[] | null = null;
let pendingProjects: ProjectsStore | null = null;
let pendingPassports: HomePassport[] | null = null;

export function identityWritesHeld(): boolean {
  return identityCheckPending() && !activeAccountPartition();
}

export function readPendingSaved(): SavedContractor[] | null {
  return pendingSaved ? [...pendingSaved] : null;
}

export function readPendingProjects(): ProjectsStore | null {
  return pendingProjects;
}

export function readPendingPassports(): HomePassport[] | null {
  return pendingPassports ? [...pendingPassports] : null;
}

export function queuePendingSaved(rows: SavedContractor[]): void {
  pendingSaved = [...rows];
}

export function queuePendingProjects(store: ProjectsStore): void {
  pendingProjects = store;
}

export function queuePendingPassports(passports: HomePassport[]): void {
  pendingPassports = [...passports];
}

export function takePendingWrites(): {
  saved: SavedContractor[] | null;
  projects: ProjectsStore | null;
  passports: HomePassport[] | null;
} {
  const next = {
    saved: pendingSaved,
    projects: pendingProjects,
    passports: pendingPassports,
  };
  pendingSaved = null;
  pendingProjects = null;
  pendingPassports = null;
  return next;
}

export function clearPendingWrites(): void {
  pendingSaved = null;
  pendingProjects = null;
  pendingPassports = null;
}
