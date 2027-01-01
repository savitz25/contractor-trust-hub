/**
 * Customer-research revocation for Unified Move Candidate 7.
 * Federated sessions (mth_federated, session_generation, or mth_provision_ask_sub)
 * are allowed only while the Move link is active, the generation matches, and
 * the JWT iat is not older than revoked_before_at. Native Contractor sessions carry
 * none of those markers.
 * A 600-second access-token bound is recorded for later Auth settings. It is
 * not enforced here. R-AUTH jwt_exp stays unmeasured and is not changed.
 * This module does not read a hosted database.
 */
export const CONTRACTOR_ACCESS_JWT_MAX_SECONDS = 600;
export const REVOCATION_ENFORCEMENT = "move-link-session-generation";

const FEDERATED_METADATA_KEYS = [
  "mth_federated",
  "session_generation",
  "mth_provision_ask_sub",
] as const;

export type BoundDecision =
  | { ok: true }
  | { ok: false; reason: "jwt_bound" | "generation_mismatch" | "generation_missing" | "revoked" };

export type ResearchDenyReason =
  | "LINK_MISSING"
  | "LINK_REVOKED"
  | "LINK_AMBIGUOUS"
  | "LINK_QUERY_FAILED"
  | "LINK_STORE_UNAVAILABLE"
  | "LINK_UNREADABLE"
  | "SESSION_GENERATION_MISMATCH"
  | "SESSION_REVOKED_BEFORE_IAT";

export type ResearchDecision =
  | { ok: true; reason: "ALLOW" }
  | { ok: false; reason: ResearchDenyReason };

export type ConsumerLinkState = {
  method: "verified_ownership" | "new_specialist_account";
  revoked: boolean;
  sessionGeneration: number;
  /** Epoch seconds. Null until a revocation write sets it. */
  revokedBeforeAt: number | null;
};

/**
 * null is a confirmed absent row: the query succeeded and returned nothing.
 * store_not_installed is only the relation itself missing (42P01), so no
 * revoked specialist row can be hiding. store_unavailable is an unreadable
 * store: schema cache, a missing column, or no admin client. Those are not
 * absence. Native allow requires a confirmed absence or a readable row.
 */
export type LinkRead =
  | ConsumerLinkState
  | null
  | "malformed"
  | "ambiguous"
  | "query_failed"
  | "store_unavailable"
  | "store_not_installed";

export type IdentityLinkQuery = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

export function recordSessionGeneration(
  metadata: Record<string, unknown>,
  generation: number,
): Record<string, unknown> {
  if (!Number.isInteger(generation) || generation < 0) {
    throw new Error("generation_rejected");
  }
  return { ...metadata, session_generation: generation };
}

/**
 * Token-lifetime bound retained for the specialist fixture. The decision
 * matrix below does not call this. Auth jwt_exp is not changed from here.
 */
export function researchMutationAllowed(input: {
  jwtExpiresInSeconds: number | null;
  claimGeneration: number | null;
  linkGeneration: number | null;
  linkPresent: boolean;
  linkRevoked: boolean;
}): BoundDecision {
  if (input.linkRevoked) return { ok: false, reason: "revoked" };
  if (
    input.jwtExpiresInSeconds != null &&
    input.jwtExpiresInSeconds > CONTRACTOR_ACCESS_JWT_MAX_SECONDS
  ) {
    return { ok: false, reason: "jwt_bound" };
  }
  if (!input.linkPresent && input.claimGeneration == null) return { ok: true };
  if (!input.linkPresent || input.claimGeneration == null || input.linkGeneration == null) {
    return { ok: false, reason: "generation_missing" };
  }
  if (input.claimGeneration !== input.linkGeneration)
    return { ok: false, reason: "generation_mismatch" };
  return { ok: true };
}

export function stripFederatedAppMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...metadata };
  for (const key of FEDERATED_METADATA_KEYS) delete next[key];
  return next;
}

/** Unlink updates the link row only. It does not delete saved research. */
export function planVerifiedOwnershipUnlink(link: { sessionGeneration: number }, nowIso: string) {
  if (!Number.isInteger(link.sessionGeneration) || link.sessionGeneration < 0) {
    throw new Error("generation_rejected");
  }
  return {
    revokedAt: nowIso,
    revokedBeforeAt: nowIso,
    sessionGeneration: link.sessionGeneration + 1,
    deletesSavedResearch: false as const,
  };
}

type SessionClaims = {
  federated: boolean;
  generation: number | null;
};

function metadataRecord(appMetadata: unknown): Record<string, unknown> | "unreadable" {
  if (appMetadata == null) return {};
  if (typeof appMetadata === "string") {
    try {
      const parsed = JSON.parse(appMetadata) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      return "unreadable";
    }
    return "unreadable";
  }
  if (typeof appMetadata !== "object" || Array.isArray(appMetadata)) return "unreadable";
  return appMetadata as Record<string, unknown>;
}

/** Protected when a federated marker, session_generation, or the provision stamp is present. Null and false stay native. */
export function isFederatedMetadata(appMetadata: unknown): boolean {
  const record = metadataRecord(appMetadata);
  if (record === "unreadable") return true;
  if (record.mth_federated === true) return true;
  if (record.mth_federated != null && record.mth_federated !== false) return true;
  if (record.mth_provision_ask_sub != null) return true;
  return record.session_generation !== undefined && record.session_generation !== null;
}

function sessionClaims(appMetadata: unknown): SessionClaims {
  const record = metadataRecord(appMetadata);
  if (record === "unreadable") return { federated: true, generation: null };
  const raw = record.session_generation;
  const generation =
    typeof raw === "number" && Number.isInteger(raw) && raw >= 0
      ? raw
      : typeof raw === "string" && /^[0-9]+$/.test(raw)
        ? Number(raw)
        : null;
  const federated = isFederatedMetadata(record);
  return { federated, generation: federated ? generation : null };
}

/**
 * True only when Postgres reports that the identity relation itself is absent.
 * A missing column, a schema-cache miss, or an unspecified 42P01 is not absence.
 */
export function identityStoreMissing(error: { code?: string; message?: string } | null): boolean {
  if (error?.code !== "42P01") return false;
  const message = error.message ?? "";
  if (/column/i.test(message) || /schema cache/i.test(message)) return false;
  return /does not exist/i.test(message) && /consumer_identity_links|relation/i.test(message);
}

/** The store cannot be read. Authorization is not established. */
export function identityStoreUnavailable(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error || identityStoreMissing(error)) return false;
  const message = error.message ?? "";
  return (
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    /schema cache/i.test(message) ||
    (/column/i.test(message) && /does not exist/i.test(message))
  );
}

/** No admin reader is configured, so a revoked shell cannot be distinguished. */
export function linkReadWhenIdentityReaderUnavailable(): "store_unavailable" {
  return "store_unavailable";
}

function generationValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return Number(value);
  return null;
}

function revokedBeforeValue(value: unknown): number | null | "malformed" {
  if (value == null) return null;
  const parsed = Math.floor(new Date(String(value)).getTime() / 1000);
  return Number.isFinite(parsed) ? parsed : "malformed";
}

export function normalizeConsumerLink(row: unknown): ConsumerLinkState | "malformed" {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "malformed";
  const record = row as Record<string, unknown>;
  const method =
    record.method === "verified_ownership" || record.method === "new_specialist_account"
      ? record.method
      : null;
  const generation = generationValue(record.session_generation);
  const revokedBefore = revokedBeforeValue(record.revoked_before_at);
  if (!method || generation == null || revokedBefore === "malformed") return "malformed";
  return {
    method,
    revoked: record.revoked_at != null,
    sessionGeneration: generation,
    revokedBeforeAt: revokedBefore,
  };
}

/** Classify one link query. This function does not open a connection. */
export function classifyIdentityLinkRead(query: IdentityLinkQuery): LinkRead {
  if (query.error?.code === "PGRST116") return "ambiguous";
  if (query.error) {
    if (identityStoreMissing(query.error)) return "store_not_installed";
    if (identityStoreUnavailable(query.error)) return "store_unavailable";
    return "query_failed";
  }
  if (Array.isArray(query.data)) {
    if (query.data.length === 0) return null;
    if (query.data.length > 1) return "ambiguous";
    return normalizeConsumerLink(query.data[0]);
  }
  if (query.data == null) return null;
  return normalizeConsumerLink(query.data);
}

function denyStatus(link: Exclude<LinkRead, ConsumerLinkState | null>): ResearchDenyReason {
  if (link === "ambiguous") return "LINK_AMBIGUOUS";
  if (link === "query_failed") return "LINK_QUERY_FAILED";
  if (link === "store_unavailable") return "LINK_STORE_UNAVAILABLE";
  if (link === "store_not_installed") return "LINK_MISSING";
  return "LINK_UNREADABLE";
}

function allow(): ResearchDecision {
  return { ok: true, reason: "ALLOW" };
}

function deny(reason: ResearchDenyReason): ResearchDecision {
  return { ok: false, reason };
}

/**
 * Finding 1 matrix.
 * Native means no mth_federated claim and no session_generation claim.
 * An active native new_specialist_account is allowed. The determination
 * table has no deny row for that case. A revoked new_specialist_account
 * shell is denied. verified_ownership stays allowed after unlink.
 */
export function customerResearchDecisionFromLink(
  appMetadata: unknown,
  link: LinkRead,
  iat: number | null = null,
): ResearchDecision {
  const claims = sessionClaims(appMetadata);
  if (link === "store_not_installed") {
    return claims.federated ? deny("LINK_MISSING") : allow();
  }
  if (typeof link === "string") {
    return deny(denyStatus(link));
  }
  if (!claims.federated) {
    if (link == null) return allow();
    if (link.method === "verified_ownership") return allow();
    if (link.method === "new_specialist_account")
      return link.revoked ? deny("LINK_REVOKED") : allow();
    return deny("LINK_UNREADABLE");
  }
  if (link == null) return deny("LINK_MISSING");
  if (link.revoked) return deny("LINK_REVOKED");
  if (claims.generation == null || claims.generation !== link.sessionGeneration) {
    return deny("SESSION_GENERATION_MISMATCH");
  }
  if (link.revokedBeforeAt != null && (iat == null || iat < link.revokedBeforeAt)) {
    return deny("SESSION_REVOKED_BEFORE_IAT");
  }
  return allow();
}

/** No link row supplied. Native sessions are allowed. Federated sessions are not. */
export function customerResearchDecision(appMetadata: unknown): ResearchDecision {
  return customerResearchDecisionFromLink(appMetadata, null, null);
}

/**
 * Mirror of the NOT APPLIED draft mth_internal.mth_session_is_active.
 * A marker-free session is active without a link row. A provision stamp is
 * not marker-free. This function does not open a database connection and is
 * not a live PostgREST or RLS result.
 */
export function unappliedDraftSessionIsActive(input: {
  appMetadata: unknown;
  link: { revoked: boolean; sessionGeneration: number; revokedBeforeAt: number | null } | null;
  iat: number | null;
}): boolean {
  const record = metadataRecord(input.appMetadata);
  if (record === "unreadable") return false;
  const fed = record.mth_federated;
  if (fed != null && fed !== false && fed !== true && fed !== "true" && fed !== "false")
    return false;
  const federated = fed === true || fed === "true";
  const provisionPresent = record.mth_provision_ask_sub != null;
  const rawGeneration = record.session_generation;
  if (
    rawGeneration != null &&
    typeof rawGeneration !== "string" &&
    typeof rawGeneration !== "number"
  )
    return false;
  const generationText = rawGeneration == null ? null : String(rawGeneration);
  if (!federated && !provisionPresent && generationText == null) return true;
  if (generationText == null || !/^[0-9]+$/.test(generationText)) return false;
  const generation = Number(generationText);
  if (!input.link || input.link.revoked || input.link.sessionGeneration !== generation)
    return false;
  if (
    input.link.revokedBeforeAt != null &&
    (input.iat == null || input.iat < input.link.revokedBeforeAt)
  )
    return false;
  return true;
}
