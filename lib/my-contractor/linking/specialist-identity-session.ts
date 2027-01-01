/**
 * Server-side Contractor session after a successful specialist consume.
 * Cookies are issued only through Supabase Auth verifyOtp of an admin
 * generateLink token. Unsigned cookies are refused. Failure and proof
 * responses never mint a session.
 */
import { supabaseAuthCookieNames } from "../../supabase/auth-cookies";
import { recordSessionGeneration, unappliedDraftSessionIsActive } from "./session-generation";

export type SessionCookie = {
  name: string;
  value: string;
  options?: Record<string, unknown>;
};

export type ActiveConsumeLink = {
  contractorUserId: string;
  sessionGeneration: number;
  appMetadata: Record<string, unknown>;
};

export type ConsumeSessionIssuePorts = {
  loadActiveLink: (
    askSub: string,
  ) => Promise<
    | { ok: true; link: ActiveConsumeLink }
    | { ok: false; reason: "revoked" | "tombstoned" | "missing" | "error" }
  >;
  writeAppMetadata: (
    contractorUserId: string,
    metadata: Record<string, unknown>,
  ) => Promise<"ok" | "error">;
  mintAndVerify: (input: {
    contractorUserId: string;
    sessionGeneration: number;
  }) => Promise<
    | { ok: true; cookies: SessionCookie[]; userId: string; sessionGeneration: number }
    | { ok: false }
  >;
};

export type ConsumeSessionIssueResult =
  | { issued: true; cookies: SessionCookie[]; contractorUserId: string; sessionGeneration: number }
  | { issued: false; cookies: []; reason: string };

const BLOCKED_REASONS = new Set(["proof_required", "replayed", "revoked", "tombstoned"]);

export function consumeAllowsSessionIssue(redeem: {
  status: number;
  body: Record<string, unknown>;
}): boolean {
  if (redeem.status !== 200) return false;
  if (redeem.body.ok !== true) return false;
  const reason = redeem.body.reason;
  if (typeof reason === "string" && BLOCKED_REASONS.has(reason)) return false;
  return (
    typeof redeem.body.askSub === "string" &&
    redeem.body.askSub.length > 0 &&
    !redeem.body.askSub.includes("@")
  );
}

function metadataGeneration(metadata: Record<string, unknown>): number | null {
  const raw = metadata.session_generation;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === "string" && /^[0-9]+$/.test(raw)) return Number(raw);
  return null;
}

function authCookiesFrom(cookies: SessionCookie[]): SessionCookie[] {
  const allowed = new Set(supabaseAuthCookieNames(cookies.map((cookie) => cookie.name)));
  return cookies.filter((cookie) => allowed.has(cookie.name) && cookie.value.length > 0);
}

/** Unchunked `sb-<ref>-auth-token` and chunked `.0`, `.1`, ΓÇª variants. */
const AUTH_TOKEN_COOKIE = /^sb-[^-]+-auth-token(?:\.\d+)?$/;
const AUTH_CODE_VERIFIER_COOKIE = /^sb-[^-]+-auth-token-code-verifier$/;

export const EXPIRE_CONSUME_AUTH_COOKIE = {
  path: "/",
  maxAge: 0,
  httpOnly: true,
  sameSite: "lax" as const,
  secure: true,
};

export function isConsumeAuthCookieName(name: string): boolean {
  return AUTH_TOKEN_COOKIE.test(name) || AUTH_CODE_VERIFIER_COOKIE.test(name);
}

export function requestCookieNames(cookieHeader: string | null | undefined): string[] {
  if (!cookieHeader) return [];
  return cookieHeader
    .split(";")
    .map((part) => part.trim().split("=")[0] ?? "")
    .filter((name) => name.length > 0);
}

export function leftoverConsumeAuthCookieNames(
  incomingNames: readonly string[],
  issuedNames: readonly string[],
): string[] {
  const keep = new Set(issuedNames);
  const seen = new Set<string>();
  const leftover: string[] = [];
  for (const name of incomingNames) {
    if (!isConsumeAuthCookieName(name) || keep.has(name) || seen.has(name)) continue;
    seen.add(name);
    leftover.push(name);
  }
  return leftover;
}

export function serializeConsumeSetCookie(cookie: SessionCookie): string {
  const options = cookie.options ?? {};
  const sameSiteRaw = options.sameSite;
  const sameSite =
    sameSiteRaw === true
      ? "strict"
      : sameSiteRaw === false
        ? undefined
        : ((sameSiteRaw as "lax" | "strict" | "none" | undefined) ?? "lax");
  const parts = [`${cookie.name}=${cookie.value}`];
  parts.push(`Path=${typeof options.path === "string" ? options.path : "/"}`);
  if (sameSite) parts.push(`SameSite=${sameSite}`);
  if (options.secure !== false) parts.push("Secure");
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (typeof options.maxAge === "number") parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

/**
 * Cookies to attach on a consume response. Failure and proof statuses
 * return an empty list so leftover Account A cookies stay untouched.
 * On 200, leftover `sb-*-auth-token*` names that are not in the new
 * session are expired so unchunked/chunked replacements cannot bleed.
 */
export function consumeSetCookies(input: {
  status: number;
  incomingNames: readonly string[];
  issued: ConsumeSessionIssueResult;
}): SessionCookie[] {
  if (input.status !== 200 || !input.issued.issued) return [];
  const issued = authCookiesFrom(input.issued.cookies);
  if (issued.length === 0) return [];
  const leftovers = leftoverConsumeAuthCookieNames(
    input.incomingNames,
    issued.map((cookie) => cookie.name),
  );
  return [
    ...issued,
    ...leftovers.map((name) => ({
      name,
      value: "",
      options: { ...EXPIRE_CONSUME_AUTH_COOKIE },
    })),
  ];
}

export async function issueConsumeSession(
  redeem: { status: number; body: Record<string, unknown> },
  ports: ConsumeSessionIssuePorts,
): Promise<ConsumeSessionIssueResult> {
  if (!consumeAllowsSessionIssue(redeem)) {
    return { issued: false, cookies: [], reason: "not_success" };
  }
  const askSub = String(redeem.body.askSub);
  const loaded = await ports.loadActiveLink(askSub);
  if (loaded.ok === false) {
    return { issued: false, cookies: [], reason: loaded.reason };
  }
  const { link } = loaded;
  if (!Number.isInteger(link.sessionGeneration) || link.sessionGeneration < 0) {
    return { issued: false, cookies: [], reason: "generation_rejected" };
  }
  if (metadataGeneration(link.appMetadata) !== link.sessionGeneration) {
    const written = await ports.writeAppMetadata(
      link.contractorUserId,
      recordSessionGeneration(link.appMetadata, link.sessionGeneration),
    );
    if (written !== "ok") {
      return { issued: false, cookies: [], reason: "metadata_write_failed" };
    }
  }
  const minted = await ports.mintAndVerify({
    contractorUserId: link.contractorUserId,
    sessionGeneration: link.sessionGeneration,
  });
  if (!minted.ok) {
    return { issued: false, cookies: [], reason: "session_unavailable" };
  }
  if (minted.userId !== link.contractorUserId || minted.sessionGeneration !== link.sessionGeneration) {
    return { issued: false, cookies: [], reason: "session_mismatch" };
  }
  const cookies = authCookiesFrom(minted.cookies);
  if (cookies.length === 0) {
    return { issued: false, cookies: [], reason: "unsigned_cookie_refused" };
  }
  const active = unappliedDraftSessionIsActive({
    appMetadata: { ...link.appMetadata, session_generation: link.sessionGeneration },
    link: { revoked: false, sessionGeneration: link.sessionGeneration, revokedBeforeAt: null },
    iat: Math.floor(Date.now() / 1000),
  });
  if (!active) {
    return { issued: false, cookies: [], reason: "session_inactive" };
  }
  return {
    issued: true,
    cookies,
    contractorUserId: link.contractorUserId,
    sessionGeneration: link.sessionGeneration,
  };
}
