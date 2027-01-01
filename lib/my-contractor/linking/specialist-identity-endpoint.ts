/**
 * Local Contractor consumer for specialist identity assertions.
 * Callers that are allowed to verify pass the test-only public key.
 * This module does not embed that key.
 * This module does not call generateLink and does not answer unless
 * MTH_SPECIALIST_IDENTITY_SYNTHETIC=local-test. VERCEL_ENV=production is refused.
 * Production keys are not read. Email never selects an account.
 * Contractor consumer_identity_links is the only link table. This process is the
 * in-memory stand-in until that draft is applied.
 * A new specialist is a Contractor user uuid created before the link. new:{central}
 * is not a contractor_user_id. A missing verification key does not verify.
 */
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";

export const SYNTHETIC_CONTRACTOR_AUDIENCE = "https://synthetic.contractortrusthub.test";
/** Bound for a Move access JWT. A short lifetime is not revocation. */
export const CONTRACTOR_ACCESS_JWT_MAX_SECONDS = 600;
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_ASSERTION_TTL_MS = 60_000;
const CONTRACT = "mth-specialist-identity/1";
const KEY_ID = "mth-specialist-identity/1";

type Claims = {
  aud: string;
  centralExp: number;
  contract: string;
  email: string;
  emailVerified: boolean;
  exp: number;
  iat: number;
  jti: string;
  keyId: string;
  nonceHash: string;
  purpose: string;
  sub: string;
  unlink: boolean;
};

type Link = {
  centralSubject: string;
  specialistSubject: string;
  method: "verified_ownership" | "new_specialist_account";
  revokedAt: number | null;
  centralSignedOut: boolean;
  sessionGeneration: number;
};

type SpecialistSession = {
  sessionId: string;
  centralSubject: string;
  specialistSubject: string;
  expiresAt: number;
  revoked: boolean;
  sessionGeneration: number;
  appMetadata: { session_generation: number };
  contractorAccessExpiresAt: number;
};

type EndpointResult = { status: number; body: Record<string, unknown> };

const links = new Map<string, Link>();
const sessions: SpecialistSession[] = [];
const consumedJti = new Set<string>();
const provisionedUsers = new Map<string, { id: string; centralSubject: string }>();
let sequence = 0;
let contractorUserIdFactory: () => string = randomUUID;

const CONTRACTOR_USER_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function resetSyntheticContractorIdentity() {
  links.clear();
  sessions.length = 0;
  consumedJti.clear();
  provisionedUsers.clear();
  sequence = 0;
  contractorUserIdFactory = randomUUID;
}

export function useContractorUserIdFactory(factory: () => string) {
  contractorUserIdFactory = factory;
}

export function syntheticIdentityRuntimeAllowed(env: Record<string, string | undefined>): boolean {
  if (env.VERCEL_ENV === "production") return false;
  return env.MTH_SPECIALIST_IDENTITY_SYNTHETIC === "local-test";
}

export function selectExistingByEmail() {
  return {
    ok: false as const,
    reason: "email_lookup_refused" as const,
    selectedSpecialistSubject: null,
    registrationRequired: false as const,
  };
}

export function rememberVerifiedLink(centralSubject: string, specialistSubject: string) {
  links.set(centralSubject, {
    centralSubject,
    specialistSubject,
    method: "verified_ownership",
    revokedAt: null,
    centralSignedOut: false,
    sessionGeneration: 0,
  });
}

export function specialistSession(sessionId: string, now: number) {
  const session = sessions.find((item) => item.sessionId === sessionId);
  if (!session) return { ok: false as const, reason: "missing" as const };
  if (session.revoked) return { ok: false as const, reason: "revoked" as const };
  const link = links.get(session.centralSubject);
  if (
    !link ||
    link.revokedAt != null ||
    link.centralSignedOut ||
    link.sessionGeneration !== session.sessionGeneration
  ) {
    return { ok: false as const, reason: "revoked" as const };
  }
  if (!(session.expiresAt > now)) return { ok: false as const, reason: "expired" as const };
  return { ok: true as const, session };
}

export function postSpecialistConsume(
  input: unknown,
  env: Record<string, string | undefined>,
  publicSpki?: string | null,
): EndpointResult {
  if (!syntheticIdentityRuntimeAllowed(env)) return disabled();
  const verified = verifyIncoming(input, "contractor.workspace:continue", publicSpki ?? null);
  if (!verified.ok)
    return { status: verified.status, body: { ok: false, reason: verified.reason } };
  const { claims, now } = verified;
  if (consumedJti.has(claims.jti)) return { status: 403, body: { ok: false, reason: "replayed" } };
  consumedJti.add(claims.jti);
  const existing = links.get(claims.sub);
  if (existing?.revokedAt != null) return { status: 403, body: { ok: false, reason: "revoked" } };
  const fresh = asRecord(input)?.freshCentralSignIn === true;
  if (existing?.centralSignedOut && !fresh)
    return { status: 403, body: { ok: false, reason: "signed_out" } };
  if (existing?.centralSignedOut && fresh) existing.centralSignedOut = false;
  let link = existing ?? null;
  let accountOutcome: "linked" | "new_specialist_account" = "linked";
  let provisionOrder: "user_then_link" | "existing_link" = "existing_link";
  if (!link) {
    const emailOk =
      claims.emailVerified === true && claims.email.includes("@") && !claims.email.includes(" ");
    if (!emailOk) {
      return {
        status: 403,
        body: {
          ok: false,
          reason: "email_unverified",
          registrationRequired: false,
          specialistLoginRequired: false,
          accountOutcome: "email_unverified",
          specialistSubject: null,
        },
      };
    }
    const collision = stringField(asRecord(input), "existingSpecialistSubjectForEmail");
    if (collision) {
      return {
        status: 403,
        body: {
          ok: false,
          reason: "proof_required",
          accountOutcome: "proof_screen",
          specialistSubject: null,
          registrationRequired: false,
          specialistLoginRequired: true,
          createsConsumerAccount: false,
          emailLookup: "refused",
        },
      };
    }
    const specialistSubject = provisionContractorUserThenLink(claims.sub);
    if (!specialistSubject) {
      return { status: 403, body: { ok: false, reason: "contractor_user_missing" } };
    }
    link = {
      centralSubject: claims.sub,
      specialistSubject,
      method: "new_specialist_account",
      revokedAt: null,
      centralSignedOut: false,
      sessionGeneration: 0,
    };
    links.set(claims.sub, link);
    accountOutcome = "new_specialist_account";
    provisionOrder = "user_then_link";
  }
  const session: SpecialistSession = {
    sessionId: `move-session-${++sequence}`,
    centralSubject: claims.sub,
    specialistSubject: link.specialistSubject,
    expiresAt: claims.centralExp,
    revoked: false,
    sessionGeneration: link.sessionGeneration,
    appMetadata: { session_generation: link.sessionGeneration },
    contractorAccessExpiresAt: Math.min(claims.centralExp, now + CONTRACTOR_ACCESS_JWT_MAX_SECONDS * 1000),
  };
  sessions.push(session);
  return {
    status: 200,
    body: {
      ok: true,
      sessionId: session.sessionId,
      specialistSubject: link.specialistSubject,
      accountOutcome,
      registrationRequired: false,
      specialistLoginRequired: false,
      createsConsumerAccount: false,
      emailLookup: "refused",
      provisionOrder,
      sessionExpiresAt: session.expiresAt,
      contractorAccessExpiresAt: session.contractorAccessExpiresAt,
      sessionGeneration: session.sessionGeneration,
      appMetadata: session.appMetadata,
      now,
    },
  };
}

export function postSpecialistSessionRevoke(
  input: unknown,
  env: Record<string, string | undefined>,
  publicSpki?: string | null,
): EndpointResult {
  if (!syntheticIdentityRuntimeAllowed(env)) return disabled();
  const verified = verifyIncoming(input, "contractor.session:revoke", publicSpki ?? null);
  if (!verified.ok)
    return { status: verified.status, body: { ok: false, reason: verified.reason } };
  const { claims } = verified;
  if (consumedJti.has(claims.jti)) return { status: 403, body: { ok: false, reason: "replayed" } };
  consumedJti.add(claims.jti);
  const link = links.get(claims.sub);
  if (link) {
    link.centralSignedOut = true;
    link.sessionGeneration += 1;
    if (claims.unlink && link.revokedAt == null) link.revokedAt = claims.iat;
  }
  let ended = 0;
  for (const session of sessions) {
    if (session.centralSubject === claims.sub && !session.revoked) {
      session.revoked = true;
      ended += 1;
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      sessionsEnded: ended,
      grantsBlocked: true,
      sessionGeneration: link?.sessionGeneration ?? null,
    },
  };
}

function verifyIncoming(
  input: unknown,
  purpose: string,
  publicSpki: string | null,
): { ok: true; claims: Claims; now: number } | { ok: false; status: number; reason: string } {
  const body = asRecord(input);
  const assertion = stringField(body, "assertion");
  const signature = stringField(body, "signature");
  const nonceCookie = stringField(body, "nonceCookie");
  const now = numberField(body, "now") ?? 0;
  if (!assertion || !signature || !nonceCookie)
    return { ok: false, status: 400, reason: "claims_rejected" };
  if (!verifySignature(assertion, signature, publicSpki))
    return { ok: false, status: 403, reason: "signature_rejected" };
  const claims = parseClaims(assertion);
  if (!claims || claims.purpose !== purpose)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (claims.aud !== SYNTHETIC_CONTRACTOR_AUDIENCE)
    return { ok: false, status: 403, reason: "audience_rejected" };
  if (claims.iat > now + MAX_CLOCK_SKEW_MS)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (!(claims.exp > claims.iat) || claims.exp - claims.iat > MAX_ASSERTION_TTL_MS)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (now > claims.exp + MAX_CLOCK_SKEW_MS) return { ok: false, status: 403, reason: "expired" };
  if (browserBindingHash(nonceCookie) !== claims.nonceHash)
    return { ok: false, status: 403, reason: "browser_mismatch" };
  return { ok: true, claims, now };
}

function parseClaims(body: string): Claims | null {
  try {
    const parsed = JSON.parse(body) as Claims;
    const ordered = {
      aud: parsed.aud,
      centralExp: parsed.centralExp,
      contract: parsed.contract,
      email: parsed.email,
      emailVerified: parsed.emailVerified,
      exp: parsed.exp,
      iat: parsed.iat,
      jti: parsed.jti,
      keyId: parsed.keyId,
      nonceHash: parsed.nonceHash,
      purpose: parsed.purpose,
      sub: parsed.sub,
      unlink: parsed.unlink,
    };
    if (JSON.stringify(ordered) !== body) return null;
    if (parsed.contract !== CONTRACT || parsed.keyId !== KEY_ID) return null;
    if (parsed.sub.includes("@")) return null;
    if (typeof parsed.emailVerified !== "boolean" || typeof parsed.email !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function provisionContractorUserThenLink(centralSubject: string): string | null {
  const id = contractorUserIdFactory();
  if (!CONTRACTOR_USER_UUID.test(id) || provisionedUsers.has(id)) return null;
  provisionedUsers.set(id, { id, centralSubject });
  if (!provisionedUsers.has(id)) return null;
  return id;
}

function verifySignature(body: string, signature: string, publicSpki: string | null): boolean {
  try {
    if (!publicSpki) return false;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false;
    const raw = Buffer.from(signature, "base64");
    if (raw.length !== 64 || raw.toString("base64") !== signature) return false;
    const key = createPublicKey({
      key: Buffer.from(publicSpki, "base64"),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(body), key, raw);
  } catch {
    return false;
  }
}

function browserBindingHash(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex");
}

function disabled(): EndpointResult {
  return { status: 404, body: { ok: false, reason: "synthetic_disabled" } };
}

function asRecord(input: unknown): Record<string, unknown> | null {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : null;
}

function stringField(body: Record<string, unknown> | null, key: string): string | null {
  const value = body?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberField(body: Record<string, unknown> | null, key: string): number | null {
  const value = body?.[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}
