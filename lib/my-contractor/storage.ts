/**
 * Guest-first My Contractor persistence (localStorage).
 * Guest keys stay on the existing Contractor names.
 * Signed-in keys are those bases plus :user:{userId}.
 * Sign-out hides the account key and does not delete guest research.
 */

import type { SavedContractor } from "@/lib/saved/store";
import type { ProjectsStore } from "@/lib/projects/types";
import type { HomePassport } from "@/lib/passport/types";
import {
  accountPassportKey,
  accountProjectsKey,
  accountSavedKey,
  accountWorkspaceKey,
  activeAccountPartition,
  isOpaqueAccountId,
  rememberAccountPartition,
} from "@/lib/my-contractor/device-partition";
import {
  identityCheckFinished,
  normalizePlanOwner,
} from "@/lib/my-contractor/plan-owner";
import {
  identityWritesHeld,
  queuePendingPassports,
  queuePendingProjects,
  queuePendingSaved,
  readPendingPassports,
  readPendingProjects,
  readPendingSaved,
  takePendingWrites,
} from "@/lib/my-contractor/pending-writes";
import {
  PASSPORT_GUEST_KEY,
  PROJECTS_GUEST_KEY,
  PROJECTS_OWNER_KEY,
  SAVED_GUEST_KEY,
  SAVED_MAX,
  SAVED_OWNER_KEY,
  WORKSPACE_GUEST_KEY,
  accountUpdatedAtKey,
  emptyContractorState,
  emptyProjectsStore,
  nowIso,
  type MyContractorState,
} from "@/lib/my-contractor/types";

export const MY_CONTRACTOR_CHANGE_EVENT = "cth-my-contractor-store";
export const SAVED_CHANGE_EVENT = "cth-saved-change";
export const PROJECTS_CHANGE_EVENT = "cth-projects-change";

let activeUserId: string | null = null;
let cloudPushHandler: ((userId: string, state: MyContractorState) => void) | null = null;

export function registerMyContractorCloudPush(
  handler: ((userId: string, state: MyContractorState) => void) | null,
): void {
  cloudPushHandler = handler;
}

export function getMyContractorStorageUserId(): string | null {
  return activeUserId;
}

export function getMyContractorStorageMode(): "guest" | "signed_in" {
  return activeUserId ? "signed_in" : "guest";
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function dispatchChange(): void {
  if (!isBrowser()) return;
  window.dispatchEvent(new Event(MY_CONTRACTOR_CHANGE_EVENT));
  window.dispatchEvent(new Event(SAVED_CHANGE_EVENT));
  window.dispatchEvent(new CustomEvent(PROJECTS_CHANGE_EVENT));
}

function readJson<T>(key: string): T | null {
  if (!isBrowser()) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  if (!isBrowser()) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function parseSaved(raw: unknown): SavedContractor[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const rows: SavedContractor[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const slug = (row as SavedContractor).slug;
    if (typeof slug !== "string" || seen.has(slug)) continue;
    seen.add(slug);
    rows.push(row as SavedContractor);
    if (rows.length >= SAVED_MAX) break;
  }
  return rows;
}

function parseProjects(raw: unknown): ProjectsStore {
  if (!raw || typeof raw !== "object") return emptyProjectsStore();
  const store = raw as ProjectsStore;
  if (store.version !== 1) return emptyProjectsStore();
  return {
    projects: store.projects || [],
    watches: store.watches || [],
    alerts: store.alerts || [],
    analyses: store.analyses || [],
    version: 1,
  };
}

function parsePassports(raw: unknown): HomePassport[] {
  return Array.isArray(raw) ? (raw as HomePassport[]) : [];
}

export function readGuestOwner(): string | undefined {
  if (!isBrowser()) return undefined;
  try {
    const saved = normalizePlanOwner(localStorage.getItem(SAVED_OWNER_KEY));
    const projects = normalizePlanOwner(localStorage.getItem(PROJECTS_OWNER_KEY));
    if (saved === "guest" || projects === "guest") return "guest";
    if (saved && saved !== "guest") return saved;
    if (projects && projects !== "guest") return projects;
    return undefined;
  } catch {
    return undefined;
  }
}

export function stampGuestOwner(): void {
  if (!isBrowser() || activeAccountPartition() || !identityCheckFinished()) return;
  try {
    localStorage.setItem(SAVED_OWNER_KEY, "guest");
    localStorage.setItem(PROJECTS_OWNER_KEY, "guest");
  } catch {
    // Guest research stays readable even if the owner label cannot be stored.
  }
}

function readGuestSaved(): SavedContractor[] {
  return parseSaved(readJson(SAVED_GUEST_KEY));
}

function readGuestProjects(): ProjectsStore {
  return parseProjects(readJson(PROJECTS_GUEST_KEY));
}

function readGuestPassports(): HomePassport[] {
  return parsePassports(readJson(PASSPORT_GUEST_KEY));
}

export function readAccountSaved(accountId: string): SavedContractor[] {
  if (!isOpaqueAccountId(accountId)) return [];
  return parseSaved(readJson(accountSavedKey(accountId)));
}

export function readAccountProjects(accountId: string): ProjectsStore {
  if (!isOpaqueAccountId(accountId)) return emptyProjectsStore();
  return parseProjects(readJson(accountProjectsKey(accountId)));
}

export function readAccountPassports(accountId: string): HomePassport[] {
  if (!isOpaqueAccountId(accountId)) return [];
  return parsePassports(readJson(accountPassportKey(accountId)));
}

export function readGuestState(): MyContractorState {
  const pendingSaved = identityWritesHeld() ? readPendingSaved() : null;
  const pendingProjects = identityWritesHeld() ? readPendingProjects() : null;
  const pendingPassports = identityWritesHeld() ? readPendingPassports() : null;
  return {
    version: 1,
    saved: pendingSaved ?? readGuestSaved(),
    projectsStore: pendingProjects ?? readGuestProjects(),
    passports: pendingPassports ?? readGuestPassports(),
    owner: readGuestOwner(),
    updatedAt: "",
  };
}

export function readAccountState(accountId: string): MyContractorState {
  return {
    version: 1,
    saved: readAccountSaved(accountId),
    projectsStore: readAccountProjects(accountId),
    passports: readAccountPassports(accountId),
    owner: accountId,
    updatedAt: isBrowser() ? localStorage.getItem(accountUpdatedAtKey(accountId)) || "" : "",
  };
}

function persistAccountBlob(accountId: string, state: MyContractorState): boolean {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return false;
  const owned: MyContractorState = {
    ...state,
    owner: accountId,
    saved: parseSaved(state.saved),
    projectsStore: parseProjects(state.projectsStore),
    passports: parsePassports(state.passports),
    updatedAt: state.updatedAt || nowIso(),
  };
  const ok =
    writeJson(accountSavedKey(accountId), owned.saved) &&
    writeJson(accountProjectsKey(accountId), owned.projectsStore) &&
    writeJson(accountPassportKey(accountId), owned.passports) &&
    writeJson(accountWorkspaceKey(accountId), {
      version: 2,
      projectsStore: owned.projectsStore,
      passports: owned.passports,
      updatedAt: owned.updatedAt,
      owner: accountId,
    });
  if (!ok) return false;
  try {
    localStorage.setItem(accountUpdatedAtKey(accountId), owned.updatedAt);
  } catch {
    return false;
  }
  return true;
}

export function writeGuestSaved(rows: SavedContractor[]): boolean {
  const ok = writeJson(SAVED_GUEST_KEY, parseSaved(rows));
  if (ok) stampGuestOwner();
  return ok;
}

export function writeGuestProjects(store: ProjectsStore): boolean {
  const ok = writeJson(PROJECTS_GUEST_KEY, parseProjects(store));
  if (ok) stampGuestOwner();
  return ok;
}

export function writeGuestPassports(passports: HomePassport[]): boolean {
  return writeJson(PASSPORT_GUEST_KEY, parsePassports(passports));
}

export function writeAccountSaved(accountId: string, rows: SavedContractor[]): boolean {
  const current = readAccountState(accountId);
  return persistAccountBlob(accountId, { ...current, saved: rows, updatedAt: nowIso() });
}

export function writeAccountProjects(accountId: string, store: ProjectsStore): boolean {
  const current = readAccountState(accountId);
  return persistAccountBlob(accountId, { ...current, projectsStore: store, updatedAt: nowIso() });
}

export function writeAccountPassports(accountId: string, passports: HomePassport[]): boolean {
  const current = readAccountState(accountId);
  return persistAccountBlob(accountId, { ...current, passports, updatedAt: nowIso() });
}

function removeGuestResearch(): void {
  if (!isBrowser()) return;
  try {
    localStorage.removeItem(SAVED_GUEST_KEY);
    localStorage.removeItem(PROJECTS_GUEST_KEY);
    localStorage.removeItem(WORKSPACE_GUEST_KEY);
    localStorage.removeItem(PASSPORT_GUEST_KEY);
    localStorage.removeItem(SAVED_OWNER_KEY);
    localStorage.removeItem(PROJECTS_OWNER_KEY);
  } catch {
    // The account copy already succeeded.
  }
}

function claimGuestWorkspace(accountId: string): boolean {
  if (!isBrowser()) return false;
  const guest = {
    version: 1 as const,
    saved: readGuestSaved(),
    projectsStore: readGuestProjects(),
    passports: readGuestPassports(),
    owner: readGuestOwner(),
    updatedAt: nowIso(),
  };
  if (guest.owner !== "guest") return false;
  if (
    guest.saved.length === 0 &&
    guest.projectsStore.projects.length === 0 &&
    guest.projectsStore.watches.length === 0 &&
    guest.passports.length === 0
  ) {
    return false;
  }
  const account = readAccountState(accountId);
  const saved = [...account.saved];
  for (const row of guest.saved) {
    if (!saved.some((item) => item.slug === row.slug) && saved.length < SAVED_MAX) saved.push(row);
  }
  const projects = account.projectsStore.projects.length
    ? account.projectsStore
    : guest.projectsStore;
  const passports = account.passports.length ? account.passports : guest.passports;
  const written = persistAccountBlob(accountId, {
    version: 1,
    saved,
    projectsStore: projects,
    passports,
    owner: accountId,
    updatedAt: nowIso(),
  });
  if (!written) return false;
  removeGuestResearch();
  return true;
}

export function flushPendingAccountWrites(accountId: string | null): void {
  const pending = takePendingWrites();
  if (!pending.saved && !pending.projects && !pending.passports) return;
  if (accountId) {
    const current = readAccountState(accountId);
    persistAccountBlob(accountId, {
      version: 1,
      saved: pending.saved ?? current.saved,
      projectsStore: pending.projects ?? current.projectsStore,
      passports: pending.passports ?? current.passports,
      owner: accountId,
      updatedAt: nowIso(),
    });
    return;
  }
  if (pending.saved) writeGuestSaved(pending.saved);
  if (pending.projects) writeGuestProjects(pending.projects);
  if (pending.passports) writeGuestPassports(pending.passports);
}

export function setMyContractorStorageIdentity(userId: string | null): {
  mode: "guest" | "signed_in";
  seededFromGuest: boolean;
} {
  const trimmed = userId?.trim() || null;
  const next = isOpaqueAccountId(trimmed) ? trimmed : null;
  rememberAccountPartition(next);
  if (activeUserId === next) {
    return { mode: next ? "signed_in" : "guest", seededFromGuest: false };
  }
  const seededFromGuest = next ? claimGuestWorkspace(next) : false;
  activeUserId = next;
  dispatchChange();
  return { mode: next ? "signed_in" : "guest", seededFromGuest };
}

export function wipeLocalAccountResearch(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || !isBrowser()) return;
  try {
    localStorage.removeItem(accountSavedKey(accountId));
    localStorage.removeItem(accountProjectsKey(accountId));
    localStorage.removeItem(accountWorkspaceKey(accountId));
    localStorage.removeItem(accountPassportKey(accountId));
    localStorage.removeItem(accountUpdatedAtKey(accountId));
  } catch {
    // The server tombstone remains the source of truth.
  }
  dispatchChange();
}

export function replaceStateFromRemote(
  expectedUserId: string,
  raw: MyContractorState,
  remoteUpdatedAt?: string,
): boolean {
  if (!isOpaqueAccountId(expectedUserId)) return false;
  if (activeUserId !== expectedUserId) return false;
  if (activeAccountPartition() !== expectedUserId) return false;
  if (raw.owner !== expectedUserId) return false;
  const ok = persistAccountBlob(expectedUserId, {
    version: 1,
    saved: parseSaved(raw.saved),
    projectsStore: parseProjects(raw.projectsStore),
    passports: parsePassports(raw.passports),
    owner: expectedUserId,
    updatedAt: remoteUpdatedAt || raw.updatedAt || "",
  });
  if (ok) dispatchChange();
  return ok;
}

export function loadState(): MyContractorState {
  if (!isBrowser()) return emptyContractorState();
  if (!activeUserId) {
    const guest = readGuestState();
    if (guest.owner && guest.owner !== "guest") return emptyContractorState();
    return guest;
  }
  const account = readAccountState(activeUserId);
  if (account.owner && account.owner !== activeUserId) return emptyContractorState();
  return account;
}

export function isMyContractorStateEmpty(state: MyContractorState): boolean {
  return (
    state.saved.length === 0 &&
    state.projectsStore.projects.length === 0 &&
    state.projectsStore.watches.length === 0 &&
    state.passports.length === 0
  );
}

export function notifyContractorStoreChange(opts?: { skipCloudPush?: boolean }): void {
  dispatchChange();
  if (opts?.skipCloudPush || !activeUserId || !cloudPushHandler) return;
  const state = loadState();
  cloudPushHandler(activeUserId, { ...state, owner: activeUserId });
}

export function readActiveSaved(): SavedContractor[] {
  if (identityWritesHeld()) return readPendingSaved() ?? readGuestSaved();
  const accountId = activeAccountPartition();
  if (accountId) return readAccountSaved(accountId);
  return readGuestSaved();
}

export function writeActiveSaved(rows: SavedContractor[]): boolean {
  if (identityWritesHeld()) {
    queuePendingSaved(rows);
    notifyContractorStoreChange({ skipCloudPush: true });
    return true;
  }
  const accountId = activeAccountPartition();
  if (accountId) {
    const ok = writeAccountSaved(accountId, rows);
    if (ok) notifyContractorStoreChange();
    return ok;
  }
  const ok = writeGuestSaved(rows);
  if (ok) notifyContractorStoreChange({ skipCloudPush: true });
  return ok;
}

export function readActiveProjects(): ProjectsStore {
  if (identityWritesHeld()) return readPendingProjects() ?? readGuestProjects();
  const accountId = activeAccountPartition();
  if (accountId) return readAccountProjects(accountId);
  return readGuestProjects();
}

export function writeActiveProjects(store: ProjectsStore): boolean {
  if (identityWritesHeld()) {
    queuePendingProjects(store);
    notifyContractorStoreChange({ skipCloudPush: true });
    return true;
  }
  const accountId = activeAccountPartition();
  if (accountId) {
    const ok = writeAccountProjects(accountId, store);
    if (ok) notifyContractorStoreChange();
    return ok;
  }
  const ok = writeGuestProjects(store);
  if (ok) notifyContractorStoreChange({ skipCloudPush: true });
  return ok;
}

export function readActivePassports(): HomePassport[] {
  if (identityWritesHeld()) return readPendingPassports() ?? readGuestPassports();
  const accountId = activeAccountPartition();
  if (accountId) return readAccountPassports(accountId);
  return readGuestPassports();
}

export function writeActivePassports(passports: HomePassport[]): boolean {
  if (identityWritesHeld()) {
    queuePendingPassports(passports);
    notifyContractorStoreChange({ skipCloudPush: true });
    return true;
  }
  const accountId = activeAccountPartition();
  if (accountId) {
    const ok = writeAccountPassports(accountId, passports);
    if (ok) notifyContractorStoreChange();
    return ok;
  }
  const ok = writeGuestPassports(passports);
  if (ok) notifyContractorStoreChange({ skipCloudPush: true });
  return ok;
}
