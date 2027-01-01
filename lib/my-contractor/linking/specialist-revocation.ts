/**
 * Unlink and revocation for a specialist link.
 * Callers inject the database and GoTrue ports. This module does not open a
 * connection and does not delete saved research.
 * A verified_ownership unlink clears federated metadata. A new_specialist_account
 * unlink keeps the federated marker so the revoked shell cannot pass as native.
 */
import { createHash, createPublicKey, verify } from "node:crypto";

import {
  planVerifiedOwnershipUnlink,
  recordSessionGeneration,
  stripFederatedAppMetadata,
} from "./session-generation";

const PRODUCTION_CONTRACTOR_AUDIENCE = "https://www.contractortrusthub.com";
const REVOKE_PURPOSE = "contractor.session:revoke";
const CONTRACT = "mth-specialist-identity/1";
const KEY_ID = "mth-specialist-identity/1";
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_ASSERTION_TTL_MS = 60_000;

export type SpecialistLinkRecord = {
  askSub: string;
  contractorUserId: string;
  method: "verified_ownership" | "new_specialist_account";
  sessionGeneration: number;
  revokedAt: string | null;
  appMetadata: Record<string, unknown>;
};

export type RevocationCommand = {
  askSub: string;
  jti: string;
  nowIso: string;
  unlink: boolean;
  assertionExpiresAt: string;
};

export type RevocationPorts = {
  consumeAssertion: (input: {
    jti: string;
    askSub: string;
    expiresAt: string;
  }) => Promise<"new" | "replay">;
  readLink: (askSub: string) => Promise<SpecialistLinkRecord | null>;
  writeLink: (update: {
    askSub: string;
    sessionGeneration: number;
    revokedBeforeAt: string;
    revokedAt: string | null;
  }) => Promise<void>;
  writeMetadata: (contractorUserId: string, metadata: Record<string, unknown>) => Promise<void>;
  globalSignOut: (contractorUserId: string) => Promise<void>;
  invalidateHandoffs: (contractorUserId: string, nowIso: string) => Promise<number>;
};

export type RevocationFailure =
  | "claims_rejected"
  | "replayed"
  | "link_missing"
  | "link_revoked"
  | "link_unreadable"
  | "link_write_failed"
  | "assertion_consume_failed"
  | "metadata_write_failed"
  | "sign_out_failed"
  | "handoff_failed";

export type RevocationResult =
  | { ok: true; clearAuthCookies: true; sessionGeneration: number; savedResearchDeleted: false }
  | {
      ok: false;
      reason: RevocationFailure;
      clearAuthCookies?: boolean;
      sessionGeneration?: number;
      savedResearchDeleted: false;
    };

export type ProductionRevokeVerifier = (
  body: unknown,
) => Promise<
  { ok: true; command: RevocationCommand } | { ok: false; status: number; reason: string }
>;

type RevokeClaims = {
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

function planKeptLinkRevocation(link: { sessionGeneration: number }, nowIso: string) {
  if (!Number.isInteger(link.sessionGeneration) || link.sessionGeneration < 0) {
    throw new Error("generation_rejected");
  }
  return {
    revokedAt: null as string | null,
    revokedBeforeAt: nowIso,
    sessionGeneration: link.sessionGeneration + 1,
    deletesSavedResearch: false as const,
  };
}

function metadataAfterRevocation(
  link: SpecialistLinkRecord,
  sessionGeneration: number,
  unlink: boolean,
): Record<string, unknown> {
  if (unlink && link.method === "verified_ownership") {
    return stripFederatedAppMetadata(link.appMetadata);
  }
  const base =
    link.method === "new_specialist_account"
      ? { ...link.appMetadata, mth_federated: true }
      : link.appMetadata;
  return recordSessionGeneration(base, sessionGeneration);
}

/** Finding 1 and Finding 8 write order. Saved research is not deleted. */
export async function executeSpecialistRevocation(
  command: RevocationCommand,
  ports: RevocationPorts,
): Promise<RevocationResult> {
  if (
    !command.askSub ||
    !command.jti ||
    !command.nowIso ||
    !command.assertionExpiresAt ||
    command.askSub.includes("@") ||
    command.jti.includes("@")
  ) {
    return { ok: false, reason: "claims_rejected", savedResearchDeleted: false };
  }
  let consumed: "new" | "replay";
  try {
    consumed = await ports.consumeAssertion({
      jti: command.jti,
      askSub: command.askSub,
      expiresAt: command.assertionExpiresAt,
    });
  } catch {
    return { ok: false, reason: "assertion_consume_failed", savedResearchDeleted: false };
  }
  if (consumed === "replay") return { ok: false, reason: "replayed", savedResearchDeleted: false };

  let link: SpecialistLinkRecord | null;
  try {
    link = await ports.readLink(command.askSub);
  } catch {
    return { ok: false, reason: "link_unreadable", savedResearchDeleted: false };
  }
  if (!link) return { ok: false, reason: "link_missing", savedResearchDeleted: false };
  if (link.revokedAt) return resumeCommittedUnlink(link, command, ports);

  let planned: {
    revokedAt: string | null;
    revokedBeforeAt: string;
    sessionGeneration: number;
    deletesSavedResearch: false;
  };
  try {
    planned = command.unlink
      ? planVerifiedOwnershipUnlink(link, command.nowIso)
      : planKeptLinkRevocation(link, command.nowIso);
  } catch {
    return { ok: false, reason: "link_unreadable", savedResearchDeleted: false };
  }

  try {
    await ports.writeLink({
      askSub: link.askSub,
      sessionGeneration: planned.sessionGeneration,
      revokedBeforeAt: planned.revokedBeforeAt,
      revokedAt: command.unlink ? planned.revokedAt : null,
    });
  } catch {
    return { ok: false, reason: "link_write_failed", savedResearchDeleted: false };
  }

  return finishRevocationSideEffects(link, command, ports, planned.sessionGeneration);
}

/**
 * A later authorized assertion may finish metadata, sign-out, and handoff
 * invalidation after the link write has already committed. The link row stays
 * revoked, its generation does not move again, and saved research is not deleted.
 * A keep-link command cannot resume an unlink. Replay is refused earlier.
 */
async function resumeCommittedUnlink(
  link: SpecialistLinkRecord,
  command: RevocationCommand,
  ports: RevocationPorts,
): Promise<RevocationResult> {
  if (!command.unlink) {
    return { ok: false, reason: "link_revoked", savedResearchDeleted: false };
  }
  return finishRevocationSideEffects(link, command, ports, link.sessionGeneration);
}

async function finishRevocationSideEffects(
  link: SpecialistLinkRecord,
  command: RevocationCommand,
  ports: RevocationPorts,
  sessionGeneration: number,
): Promise<RevocationResult> {
  const metadata = metadataAfterRevocation(link, sessionGeneration, command.unlink);
  let first: RevocationFailure | null = null;
  try {
    await ports.writeMetadata(link.contractorUserId, metadata);
  } catch {
    first = "metadata_write_failed";
  }
  try {
    await ports.globalSignOut(link.contractorUserId);
  } catch {
    if (!first) first = "sign_out_failed";
  }
  try {
    await ports.invalidateHandoffs(link.contractorUserId, command.nowIso);
  } catch {
    if (!first) first = "handoff_failed";
  }
  if (first) {
    return {
      ok: false,
      reason: first,
      clearAuthCookies: true,
      sessionGeneration,
      savedResearchDeleted: false,
    };
  }
  return {
    ok: true,
    clearAuthCookies: true,
    sessionGeneration,
    savedResearchDeleted: false,
  };
}

export async function executeSpecialistRevocationFromRequest(input: {
  body: unknown;
  verifier: ProductionRevokeVerifier | null;
  ports: RevocationPorts;
}): Promise<{ status: number; body: Record<string, unknown>; clearAuthCookies: boolean }> {
  if (!input.verifier) {
    return {
      status: 404,
      body: { ok: false, reason: "production_verifier_not_configured" },
      clearAuthCookies: false,
    };
  }
  const verified = await input.verifier(input.body);
  if (!verified.ok) {
    return {
      status: verified.status,
      body: { ok: false, reason: verified.reason },
      clearAuthCookies: false,
    };
  }
  const result = await executeSpecialistRevocation(verified.command, input.ports);
  const clearAuthCookies = result.ok || result.clearAuthCookies === true;
  return {
    status: result.ok ? 200 : httpStatus(result.reason),
    body: {
      ok: result.ok,
      reason: result.ok ? "revoked" : result.reason,
      clearAuthCookies,
      sessionGeneration: result.ok ? result.sessionGeneration : (result.sessionGeneration ?? null),
      savedResearchDeleted: false,
    },
    clearAuthCookies,
  };
}

function httpStatus(reason: RevocationFailure): number {
  if (reason === "claims_rejected") return 400;
  if (reason === "replayed" || reason === "link_revoked") return 403;
  if (reason === "link_missing") return 404;
  if (reason === "handoff_failed") return 503;
  return 409;
}

/** No configured public key means the production path cannot authorize a revoke. */
export function productionRevokeVerifier(
  env: Record<string, string | undefined>,
  nowMs: number = Date.now(),
): ProductionRevokeVerifier | null {
  const publicSpki = env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY?.trim();
  if (!publicSpki) return null;
  return async (body) => verifyProductionRevoke(body, publicSpki, nowMs);
}

function verifyProductionRevoke(
  input: unknown,
  publicSpki: string,
  nowMs: number,
): { ok: true; command: RevocationCommand } | { ok: false; status: number; reason: string } {
  const body = asRecord(input);
  const assertion = stringField(body, "assertion");
  const signature = stringField(body, "signature");
  const nonceCookie = stringField(body, "nonceCookie");
  if (!assertion || !signature || !nonceCookie)
    return { ok: false, status: 400, reason: "claims_rejected" };
  if (!verifySignature(assertion, signature, publicSpki))
    return { ok: false, status: 403, reason: "signature_rejected" };
  const claims = parseClaims(assertion);
  if (!claims || claims.purpose !== REVOKE_PURPOSE)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (claims.aud !== PRODUCTION_CONTRACTOR_AUDIENCE)
    return { ok: false, status: 403, reason: "audience_rejected" };
  if (claims.iat > nowMs + MAX_CLOCK_SKEW_MS)
    return { ok: false, status: 403, reason: "claims_rejected" };
  if (!(claims.exp > claims.iat) || claims.exp - claims.iat > MAX_ASSERTION_TTL_MS) {
    return { ok: false, status: 403, reason: "claims_rejected" };
  }
  if (nowMs > claims.exp + MAX_CLOCK_SKEW_MS) return { ok: false, status: 403, reason: "expired" };
  if (browserBindingHash(nonceCookie) !== claims.nonceHash)
    return { ok: false, status: 403, reason: "browser_mismatch" };
  return {
    ok: true,
    command: {
      askSub: claims.sub,
      jti: claims.jti,
      nowIso: new Date(nowMs).toISOString(),
      unlink: claims.unlink,
      assertionExpiresAt: new Date(claims.exp).toISOString(),
    },
  };
}

function parseClaims(body: string): RevokeClaims | null {
  try {
    const parsed = JSON.parse(body) as RevokeClaims;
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
    if (typeof parsed.sub !== "string" || parsed.sub.length === 0 || parsed.sub.includes("@"))
      return null;
    if (typeof parsed.jti !== "string" || parsed.jti.length === 0 || parsed.jti.includes("@"))
      return null;
    if (typeof parsed.emailVerified !== "boolean" || typeof parsed.email !== "string") return null;
    if (typeof parsed.unlink !== "boolean") return null;
    if (typeof parsed.exp !== "number" || typeof parsed.iat !== "number") return null;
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

/**
 * GoTrue updateUserById merges app_metadata. A missing federated key is sent
 * as null so the merge deletes it. Keys that remain are left unchanged.
 */
export function appMetadataWriteForGoTrueMerge(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...metadata };
  for (const key of ["mth_federated", "session_generation", "mth_provision_ask_sub"]) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) payload[key] = null;
  }
  return payload;
}
