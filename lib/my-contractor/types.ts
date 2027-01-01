import type { SavedContractor } from "@/lib/saved/store";
import type { ProjectsStore } from "@/lib/projects/types";
import type { HomePassport } from "@/lib/passport/types";

export const MY_CONTRACTOR_PATH = "/my-contractor";
export const SAVED_GUEST_KEY = "cth-saved-contractors-v1";
export const PROJECTS_GUEST_KEY = "cth-projects-store-v1";
export const WORKSPACE_GUEST_KEY = "cth-durable-workspace-v2";
export const PASSPORT_GUEST_KEY = "cth-passports-v1";
export const SAVED_OWNER_KEY = "cth-saved-contractors-v1:owner";
export const PROJECTS_OWNER_KEY = "cth-projects-store-v1:owner";
export const WORKSPACE_TABLE = "my_contractor_workspaces";
export const SAVED_MAX = 200;

export type MyContractorState = {
  version: 1;
  saved: SavedContractor[];
  projectsStore: ProjectsStore;
  passports: HomePassport[];
  owner?: string;
  updatedAt: string;
};

export function savedUserStoreKey(userId: string): string {
  return `${SAVED_GUEST_KEY}:user:${userId}`;
}

export function projectsUserStoreKey(userId: string): string {
  return `${PROJECTS_GUEST_KEY}:user:${userId}`;
}

export function workspaceUserStoreKey(userId: string): string {
  return `${WORKSPACE_GUEST_KEY}:user:${userId}`;
}

export function passportUserStoreKey(userId: string): string {
  return `${PASSPORT_GUEST_KEY}:user:${userId}`;
}

export function accountUpdatedAtKey(userId: string): string {
  return `cth:my-contractor:v1:user:${userId}:updatedAt`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function emptyProjectsStore(): ProjectsStore {
  return { projects: [], watches: [], alerts: [], analyses: [], version: 1 };
}

export function emptyContractorState(): MyContractorState {
  return {
    version: 1,
    saved: [],
    projectsStore: emptyProjectsStore(),
    passports: [],
    updatedAt: nowIso(),
  };
}
