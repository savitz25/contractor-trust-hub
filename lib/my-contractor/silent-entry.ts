/**
 * Guest direct entry into My Contractor.
 * CONTRACTOR_ASK_SILENT_ENTRY_ENABLED defaults off. Exact "true" only.
 * CONTRACTOR_SPECIALIST_HANDOFF_ENABLED remains the existing one-click gate.
 * This module does not read credentials and does not mint a session.
 * Cookie presence is not a session. Callers pass verified, signed-out, or indeterminate.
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

export type SilentEntrySessionState = "verified" | "signed-out" | "indeterminate";

export type SilentEntryVerifiedUser = {
  id: string;
  email?: string | null;
  app_metadata?: unknown;
};

export type SilentEntrySession =
  | { state: "verified"; user: SilentEntryVerifiedUser }
  | { state: "signed-out"; reason: "missing" | "expired" | "malformed" | "revoked" }
  | { state: "indeterminate"; reason: "session_unread" | "revocation_unread" };

type AuthErrorShape = {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
};

const REVOCATION_UNREAD = new Set([
  "LINK_QUERY_FAILED",
  "LINK_STORE_UNAVAILABLE",
  "LINK_AMBIGUOUS",
]);

const REVOCATION_SIGNED_OUT = new Set([
  "LINK_REVOKED",
  "SESSION_GENERATION_MISMATCH",
  "SESSION_REVOKED_BEFORE_IAT",
  "LINK_MISSING",
  "LINK_UNREADABLE",
]);

function authErrorShape(value: unknown): AuthErrorShape | null {
  if (value == null) return null;
  if (typeof value === "string") return { message: value };
  if (typeof value !== "object") return null;
  const record = value as { message?: unknown; code?: unknown; status?: unknown; name?: unknown };
  const message = typeof record.message === "string" ? record.message : undefined;
  const code = typeof record.code === "string" ? record.code : undefined;
  const status = typeof record.status === "number" ? record.status : undefined;
  const name = typeof record.name === "string" ? record.name : undefined;
  if (message == null && code == null && status == null && name == null) return null;
  return { message, code, status, name };
}

function isSessionUnread(shape: AuthErrorShape | null, thrown: unknown): boolean {
  const thrownShape = authErrorShape(thrown);
  const names = [shape?.name, thrownShape?.name].map((name) => (name ?? "").toLowerCase());
  if (names.includes("authretryablefetcherror")) return true;
  for (const status of [shape?.status, thrownShape?.status]) {
    if (status === 0 || (typeof status === "number" && status >= 500)) return true;
  }
  const thrownMessage = thrown instanceof Error ? thrown.message : typeof thrown === "string" ? thrown : "";
  const message = [shape?.message, thrownShape?.message, thrownMessage].filter(Boolean).join(" ").toLowerCase();
  return /timeout|timed out|network|fetch failed|failed to fetch|econnreset|enotfound|econnrefused|eai_again|socket hang up|\baborted\b/.test(
    message,
  );
}

/**
 * Classify one getUser result. This function does not open a connection.
 * A missing cookie is signed out even when the read also failed.
 * A user plus an error is indeterminate: the identity is not treated as verified.
 */
export function classifyAuthSessionRead(input: {
  cookiePresent: boolean;
  userPresent: boolean;
  error?: unknown;
  thrown?: unknown;
}):
  | { outcome: "continue" }
  | { outcome: "signed-out"; reason: "missing" | "expired" | "malformed" | "revoked" }
  | { outcome: "indeterminate"; reason: "session_unread" } {
  const shape = authErrorShape(input.error) ?? authErrorShape(input.thrown);
  if (!input.cookiePresent && !input.userPresent) {
    return { outcome: "signed-out", reason: "missing" };
  }
  if (input.userPresent && authErrorShape(input.error) == null && input.thrown == null) {
    return { outcome: "continue" };
  }
  if (input.userPresent || isSessionUnread(shape, input.thrown)) {
    return { outcome: "indeterminate", reason: "session_unread" };
  }
  if (!shape) return { outcome: "signed-out", reason: "expired" };

  const code = (shape.code ?? "").toLowerCase();
  const message = (shape.message ?? "").toLowerCase();
  if (
    code === "refresh_token_not_found" ||
    code === "refresh_token_already_used" ||
    code === "invalid_refresh_token" ||
    message.includes("refresh token") ||
    message.includes("jwt expired") ||
    message.includes("token has expired") ||
    message.includes("session expired")
  ) {
    return { outcome: "signed-out", reason: "expired" };
  }
  if (
    code === "bad_jwt" ||
    code === "invalid_jwt" ||
    message.includes("invalid jwt") ||
    message.includes("unable to parse") ||
    message.includes("invalid claim") ||
    message.includes("malformed") ||
    message.includes("auth session missing")
  ) {
    return { outcome: "signed-out", reason: "malformed" };
  }
  if (
    code === "session_not_found" ||
    code === "user_not_found" ||
    code === "user_banned" ||
    message.includes("session not found") ||
    message.includes("user not found") ||
    message.includes("revoked")
  ) {
    return { outcome: "signed-out", reason: "revoked" };
  }
  if (shape.status === 401 && !code && !message) {
    return { outcome: "indeterminate", reason: "session_unread" };
  }
  if ((shape.status === 400 || shape.status === 401 || shape.status === 403) && message && !code) {
    return { outcome: "signed-out", reason: "malformed" };
  }
  if (!code && !message) return { outcome: "signed-out", reason: "expired" };
  return { outcome: "indeterminate", reason: "session_unread" };
}

/** Map the existing customer-research decision. Do not invent a second matrix. */
export function classifyRevocationForSilentEntry(decision: {
  ok: boolean;
  reason: string;
}):
  | { state: "verified" }
  | { state: "signed-out"; reason: "revoked" }
  | { state: "indeterminate"; reason: "revocation_unread" } {
  if (decision.ok && decision.reason === "ALLOW") return { state: "verified" };
  if (!decision.ok && REVOCATION_SIGNED_OUT.has(decision.reason)) {
    return { state: "signed-out", reason: "revoked" };
  }
  if (!decision.ok && REVOCATION_UNREAD.has(decision.reason)) {
    return { state: "indeterminate", reason: "revocation_unread" };
  }
  return { state: "indeterminate", reason: "revocation_unread" };
}

/**
 * Next.js sets next-router-prefetch to "1" or "2".
 * A background read must not start begin or set the attempt cookie.
 */
export function silentEntryRequestIsPrefetch(headers: { get(name: string): string | null }): boolean {
  const purpose = `${headers.get("purpose") ?? ""} ${headers.get("sec-purpose") ?? ""}`.toLowerCase();
  if (purpose.includes("prefetch")) return true;
  const routerPrefetch = headers.get("next-router-prefetch");
  if (routerPrefetch === "1" || routerPrefetch === "2") return true;
  if (headers.get("next-router-segment-prefetch")) return true;
  return headers.get("x-middleware-prefetch") === "1";
}

export function resolveSilentEntry(input: {
  session: SilentEntrySessionState;
  silentEnabled: boolean;
  sessionCheckReady: boolean;
  attemptCookie: string | null;
  preserveGuest: boolean;
}): SilentEntryAction {
  if (input.session === "verified" || input.session === "indeterminate" || input.preserveGuest) {
    return { action: "render" };
  }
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
