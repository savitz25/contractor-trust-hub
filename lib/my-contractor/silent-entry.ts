/**
 * Guest direct entry into My Contractor.
 * CONTRACTOR_ASK_SILENT_ENTRY_ENABLED defaults off. Exact "true" only.
 * CONTRACTOR_SPECIALIST_HANDOFF_ENABLED remains the existing one-click gate.
 * This module does not read credentials and does not mint a session.
 */

export const SILENT_ENTRY_FLAG = "CONTRACTOR_ASK_SILENT_ENTRY_ENABLED";
export const SILENT_ENTRY_ATTEMPT_COOKIE = "__Host-cth-silent-entry";
export const SILENT_ENTRY_ATTEMPT_MAX_AGE = 120;
export const SILENT_ENTRY_HUB = "contractor";
export const WORKSPACE_PATH = "/my-contractor";
export const BEGIN_PATH = "/api/specialist-identity/begin?return=ask";
export const SILENT_ENTRY_ROUTE = "/api/specialist-identity/silent-entry";
const ASK_ORIGIN = "https://www.asktrusthub.com";

export type SilentEntryAction =
  | { action: "render" }
  | { action: "begin"; location: string }
  | { action: "ask-sign-in"; location: string };

export function silentEntryEnabled(env: Record<string, string | undefined>): boolean {
  return env[SILENT_ENTRY_FLAG] === "true";
}

/** Fixed Ask sign-in return. Caller input cannot change the path. */
export function askSignedOutSignInUrl(): string {
  const next = `/my/specialist-continue?hub=${SILENT_ENTRY_HUB}`;
  return `${ASK_ORIGIN}/my/sign-in?next=${encodeURIComponent(next)}`;
}

export function silentEntryHandlesPath(pathname: string): boolean {
  return pathname === WORKSPACE_PATH || pathname === `${WORKSPACE_PATH}/`;
}

export function hasSpecialistAuthCookie(names: readonly string[]): boolean {
  return names.some((name) => name.startsWith("sb-") && name.includes("-auth-token"));
}

export function resolveSilentEntry(input: {
  hasLocalSession: boolean;
  silentEnabled: boolean;
  sessionCheckReady: boolean;
  attemptCookie: string | null;
  preserveGuest: boolean;
}): SilentEntryAction {
  if (input.hasLocalSession || input.preserveGuest) return { action: "render" };
  if (!input.silentEnabled || !input.sessionCheckReady) return { action: "render" };
  if (input.attemptCookie === "1") {
    return { action: "ask-sign-in", location: askSignedOutSignInUrl() };
  }
  return { action: "begin", location: BEGIN_PATH };
}

export function silentEntryRoutePlan(decision: SilentEntryAction): {
  status: 303;
  location: string;
  setAttemptCookie: boolean;
} {
  if (decision.action === "begin") {
    return { status: 303, location: decision.location, setAttemptCookie: true };
  }
  if (decision.action === "ask-sign-in") {
    return { status: 303, location: decision.location, setAttemptCookie: false };
  }
  return { status: 303, location: WORKSPACE_PATH, setAttemptCookie: false };
}
