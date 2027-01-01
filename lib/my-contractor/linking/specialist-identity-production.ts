/**
 * Production Ed25519 redeem for an Ask specialist continuation into Contractor.
 * This module does not mint, does not read MTH_SPECIALIST_IDENTITY_SYNTHETIC_KEY,
 * and does not accept the synthetic audience.
 * Synthetic mode is a separate route branch. When that flag is unset, a missing
 * linking flag or verification key fails closed and does not fall through.
 *
 * Env names, never values:
 * CONTRACTOR_SPECIALIST_HANDOFF_ENABLED
 * MTH_SPECIALIST_IDENTITY_VERIFY_KEY
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { CONTRACTOR_ACCESS_JWT_MAX_SECONDS } from "./session-generation";

export const PRODUCTION_ASK_ISSUER = "https://www.asktrusthub.com";
export const PRODUCTION_CONTRACTOR_AUDIENCE = "https://www.contractortrusthub.com";
const CONTRACT = "mth-specialist-identity/1";
const KEY_ID = "mth-specialist-identity/1";
const CONTINUE_PURPOSE = "contractor.workspace:continue";
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_ASSERTION_TTL_MS = 60_000;

export type ProductionConsumePorts = {
  tombstoneDecision: (askSub: string, jti: string) => Promise<"clear" | "replay" | "error">;
  /** clear is an active link. absent means no row, so a new account may be provisioned. */
  linkRevocation: (askSub: string) => Promise<"clear" | "absent" | "revoked" | "error">;
  /** Boolean existence only. An existing account is never linked from this result. */
  matchingContractorAccount: (email: string) => Promise<"absent" | "exists" | "error">;
  provisionFirstAccount: (
    askSub: string,
    email: string,
  ) => Promise<"ready" | "revoked" | "email_exists" | "error">;
  consumeJti: (
    askSub: string,
    jti: string,
    expiresAt: string,
  ) => Promise<"new" | "replay" | "error">;
};

type ContinueClaims = {
  aud: string;
  centralExp: number;
  contract: string;
  email: string;
  emailVerified: boolean;
  exp: number;
  iat: number;
  iss: string;
  jti: string;
  keyId: string;
  nonceHash: string;
  purpose: string;
  sub: string;
  unlink: boolean;
};

type EndpointResult = { status: number; body: Record<string, unknown> };

export function productionLinkingStatus(
  env: Record<string, string | undefined>,
):
  | { ok: true; publicSpki: string }
  | { ok: false; status: 404 | 503; reason: "linking_disabled" | "linking_unconfigured" } {
  if (env.CONTRACTOR_SPECIALIST_HANDOFF_ENABLED !== "true") {
    return { ok: false, status: 404, reason: "linking_disabled" };
  }
  const publicSpki = env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY?.trim() ?? "";
  if (!ed25519Public(publicSpki)) return { ok: false, status: 503, reason: "linking_unconfigured" };
  return { ok: true, publicSpki };
}

export async function redeemProductionSpecialistAssertion(
  input: unknown,
  env: Record<string, string | undefined>,
  ports: ProductionConsumePorts,
  nowMs: number = Date.now(),
): Promise<EndpointResult> {
  const gate = productionLinkingStatus(env);
  if (!gate.ok) return { status: gate.status, body: { ok: false, reason: gate.reason } };
  const verified = verifyContinue(input, gate.publicSpki, nowMs);
  if (!verified.ok)
    return { status: verified.status, body: { ok: false, reason: verified.reason } };
  const tombstone = await ports.tombstoneDecision(verified.claims.sub, verified.claims.jti);
  if (tombstone === "replay") return { status: 401, body: { ok: false, reason: "replayed" } };
  if (tombstone === "error")
    return { status: 503, body: { ok: false, reason: "identity_store_unavailable" } };
  const link = await ports.linkRevocation(verified.claims.sub);
  if (link === "revoked") return { status: 401, body: { ok: false, reason: "revoked" } };
  if (link === "error")
    return { status: 503, body: { ok: false, reason: "identity_store_unavailable" } };
  let accountOutcome: "linked" | "new_specialist_account" = "linked";
  if (link === "absent") {
    const opened = await openFirstAccount(verified.claims, ports);
    if (!opened.ok) return opened.result;
    accountOutcome = "new_specialist_account";
  }
  const consumed = await ports.consumeJti(
    verified.claims.sub,
    verified.claims.jti,
    new Date(verified.claims.exp).toISOString(),
  );
  if (consumed === "replay") return { status: 401, body: { ok: false, reason: "replayed" } };
  if (consumed !== "new")
    return { status: 503, body: { ok: false, reason: "identity_store_unavailable" } };
  const contractorAccessExpiresAt = Math.min(
    verified.claims.centralExp,
    nowMs + CONTRACTOR_ACCESS_JWT_MAX_SECONDS * 1000,
  );
  return {
    status: 200,
    body: {
      ok: true,
      redeemed: true,
      askSub: verified.claims.sub,
      jti: verified.claims.jti,
      accountOutcome,
      sessionExpiresAt: verified.claims.centralExp,
      contractorAccessExpiresAt,
    },
  };
}

async function openFirstAccount(
  claims: ContinueClaims,
  ports: ProductionConsumePorts,
): Promise<{ ok: true } | { ok: false; result: EndpointResult }> {
  const emailOk =
    claims.emailVerified === true && claims.email.includes("@") && !claims.email.includes(" ");
  if (!emailOk) {
    return {
      ok: false,
      result: {
        status: 403,
        body: {
          ok: false,
          reason: "email_unverified",
          registrationRequired: false,
          specialistLoginRequired: false,
          accountOutcome: "email_unverified",
          specialistSubject: null,
        },
      },
    };
  }
  const collision = await ports.matchingContractorAccount(claims.email);
  if (collision === "exists") return { ok: false, result: linkRequired() };
  if (collision !== "absent") {
    return {
      ok: false,
      result: { status: 503, body: { ok: false, reason: "identity_store_unavailable" } },
    };
  }
  const provisioned = await ports.provisionFirstAccount(claims.sub, claims.email);
  if (provisioned === "email_exists") return { ok: false, result: linkRequired() };
  if (provisioned === "revoked")
    return { ok: false, result: { status: 401, body: { ok: false, reason: "revoked" } } };
  if (provisioned !== "ready") {
    return {
      ok: false,
      result: { status: 503, body: { ok: false, reason: "identity_store_unavailable" } },
    };
  }
  return { ok: true };
}

function linkRequired(): EndpointResult {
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

function verifyContinue(
  input: unknown,
  publicSpki: string,
  nowMs: number,
): { ok: true; claims: ContinueClaims } | { ok: false; status: number; reason: string } {
  const body = asRecord(input);
  const assertion = stringField(body, "assertion");
  const signature = stringField(body, "signature");
  const nonceCookie = stringField(body, "nonceCookie");
  if (!assertion || !signature || !nonceCookie)
    return { ok: false, status: 400, reason: "claims_rejected" };
  if (!verifySignature(assertion, signature, publicSpki))
    return { ok: false, status: 403, reason: "signature_rejected" };
  const claims = parseClaims(assertion);
  if (!claims || claims.purpose !== CONTINUE_PURPOSE || claims.unlink) {
    return { ok: false, status: 403, reason: "claims_rejected" };
  }
  if (claims.aud !== PRODUCTION_CONTRACTOR_AUDIENCE)
    return { ok: false, status: 403, reason: "audience_rejected" };
  if (claims.iss !== PRODUCTION_ASK_ISSUER)
    return { ok: false, status: 403, reason: "issuer_rejected" };
  if (claims.iat > nowMs + MAX_CLOCK_SKEW_MS)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (!(claims.exp > claims.iat) || claims.exp - claims.iat > MAX_ASSERTION_TTL_MS) {
    return { ok: false, status: 403, reason: "claims_rejected" };
  }
  if (nowMs > claims.exp + MAX_CLOCK_SKEW_MS) return { ok: false, status: 403, reason: "expired" };
  if (!Number.isInteger(claims.centralExp))
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (nowMs > claims.centralExp + MAX_CLOCK_SKEW_MS)
    return { ok: false, status: 403, reason: "expired" };
  if (claims.centralExp < claims.exp) return { ok: false, status: 403, reason: "claims_rejected" };
  if (browserBindingHash(nonceCookie) !== claims.nonceHash)
    return { ok: false, status: 403, reason: "browser_mismatch" };
  return { ok: true, claims };
}

function parseClaims(body: string): ContinueClaims | null {
  try {
    const parsed = JSON.parse(body) as ContinueClaims;
    const ordered = {
      aud: parsed.aud,
      centralExp: parsed.centralExp,
      contract: parsed.contract,
      email: parsed.email,
      emailVerified: parsed.emailVerified,
      exp: parsed.exp,
      iat: parsed.iat,
      iss: parsed.iss,
      jti: parsed.jti,
      keyId: parsed.keyId,
      nonceHash: parsed.nonceHash,
      purpose: parsed.purpose,
      sub: parsed.sub,
      unlink: parsed.unlink,
    };
    if (JSON.stringify(ordered) !== body) return null;
    if (parsed.contract !== CONTRACT || parsed.keyId !== KEY_ID) return null;
    if (typeof parsed.sub !== "string" || parsed.sub.length === 0 || parsed.sub.includes("@"))
      return null;
    if (typeof parsed.jti !== "string" || parsed.jti.length === 0 || parsed.jti.includes("@"))
      return null;
    if (typeof parsed.emailVerified !== "boolean" || typeof parsed.email !== "string") return null;
    if (typeof parsed.unlink !== "boolean") return null;
    if (typeof parsed.iss !== "string" || typeof parsed.aud !== "string") return null;
    if (
      typeof parsed.exp !== "number" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.centralExp !== "number"
    )
      return null;
    return parsed;
  } catch {
    return null;
  }
}

function verifySignature(body: string, signature: string, publicSpki: string): boolean {
  try {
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

function ed25519Public(publicSpki: string): boolean {
  try {
    if (!publicSpki) return false;
    const key = createPublicKey({
      key: Buffer.from(publicSpki, "base64"),
      format: "der",
      type: "spki",
    });
    return key.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

function browserBindingHash(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex");
}

function asRecord(input: unknown): Record<string, unknown> | null {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : null;
}

function stringField(body: Record<string, unknown> | null, key: string): string | null {
  const value = body?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}
