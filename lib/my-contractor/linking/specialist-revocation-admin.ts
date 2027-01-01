import "server-only";

import { randomUUID } from "node:crypto";

import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/config";
import { provisionSpecialist } from "@/lib/my-contractor/linking/provision-specialist";
import {
  appMetadataWriteForGoTrueMerge,
  type RevocationPorts,
  type SpecialistLinkRecord,
} from "@/lib/my-contractor/linking/specialist-revocation";
import {
  identityIlikeExact,
  isMissingDbRelation,
  isMissingIdentityColumn,
  normalizeIdentityToken,
  contractorHandoffInvalidationCount,
  tombstoneConsumeDecision,
} from "@/lib/my-contractor/linking/linked-account-deletion";
import type { ProductionConsumePorts } from "@/lib/my-contractor/linking/specialist-identity-production";
import type {
  ConsumeSessionIssuePorts,
  SessionCookie,
} from "@/lib/my-contractor/linking/specialist-identity-session";

const PRODUCTION_CONTRACTOR_AUDIENCE = "https://www.contractortrusthub.com";

type QueryError = { code?: string; message?: string } | null;

type Admin = {
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => {
      select: (columns: string) => Promise<{ data: unknown; error: QueryError }>;
    };
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{ data: unknown; error: QueryError }>;
      };
      ilike: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{ data: unknown; error: QueryError }>;
      };
    };
    update: (row: Record<string, unknown>) => {
      eq: (
        column: string,
        value: string,
      ) => {
        is: (
          column: string,
          value: null,
        ) => {
          select: (columns: string) => Promise<{ data: unknown; error: QueryError }>;
        };
      };
    };
    delete: () => {
      eq: (
        column: string,
        value: string,
      ) => {
        eq: (column: string, value: string) => Promise<{ error: QueryError }>;
      };
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data?: unknown; error: { message?: string; code?: string } | null }>;
  auth: {
    admin: {
      getUserById: (id: string) => Promise<{
        data: {
          user: { id?: string; email?: string; app_metadata?: Record<string, unknown> } | null;
        };
        error: { message?: string } | null;
      }>;
      updateUserById: (
        id: string,
        attrs: { app_metadata: Record<string, unknown> },
      ) => Promise<{ error: { message?: string } | null }>;
      createUser: (attrs: {
        email: string;
        email_confirm: boolean;
        app_metadata: Record<string, unknown>;
      }) => Promise<{
        data: { user: { id: string } | null };
        error: { message?: string; code?: string } | null;
      }>;
      deleteUser: (id: string) => Promise<{ error: { message?: string } | null }>;
      generateLink: (attrs: { type: "magiclink"; email: string }) => Promise<{
        data: {
          user?: { id?: string; app_metadata?: Record<string, unknown> } | null;
          properties?: { hashed_token?: string; verification_type?: string };
        } | null;
        error: { message?: string } | null;
      }>;
    };
  };
};

class ExistingContractorAccountError extends Error {
  constructor() {
    super("existing_contractor_account");
    this.name = "ExistingContractorAccountError";
  }
}

async function lookupNormalized(
  admin: Admin,
  table: string,
  keyColumn: string,
  rawColumn: string,
  value: string,
): Promise<{ data: unknown; error: QueryError }> {
  const byKey = await admin
    .from(table)
    .select(rawColumn)
    .eq(keyColumn, normalizeIdentityToken(value))
    .maybeSingle();
  if (!isMissingIdentityColumn(byKey.error)) return byKey;
  return admin
    .from(table)
    .select(rawColumn)
    .ilike(rawColumn, identityIlikeExact(value))
    .maybeSingle();
}

/**
 * Production ports for specialist revocation.
 * This function is not called unless a production verification key is configured.
 * It does not delete saved research.
 */
export function productionRevocationPorts(): RevocationPorts {
  const admin = createAdminClient() as unknown as Admin;
  return {
    async consumeAssertion(input) {
      const subject = await lookupNormalized(
        admin,
        "consumer_identity_tombstones",
        "ask_sub_key",
        "ask_sub",
        input.askSub,
      );
      const jtiHit = await lookupNormalized(
        admin,
        "consumer_identity_tombstone_assertions",
        "jti_key",
        "jti",
        input.jti,
      );
      const decision = tombstoneConsumeDecision({
        askSub: input.askSub,
        jti: input.jti,
        subjectError: subject.error,
        subjectRow: subject.data,
        jtiError: jtiHit.error,
        jtiRow: jtiHit.data,
      });
      if (decision === "error")
        throw subject.error ?? jtiHit.error ?? new Error("assertion_consume_failed");
      if (decision === "replay") return "replay";
      const { data, error } = await admin
        .from("consumed_assertions")
        .insert({
          jti: input.jti,
          ask_sub: input.askSub,
          audience: PRODUCTION_CONTRACTOR_AUDIENCE,
          expires_at: input.expiresAt,
        })
        .select("jti");
      if (error?.code === "23505") return "replay";
      if (error) throw error;
      if (!Array.isArray(data) || data.length !== 1) throw new Error("assertion_consume_failed");
      return "new";
    },
    async readLink(askSub) {
      const { data, error } = await admin
        .from("consumer_identity_links")
        .select("ask_sub, contractor_user_id, method, session_generation, revoked_at")
        .eq("ask_sub", askSub)
        .maybeSingle();
      if (error) throw error;
      if (!data || typeof data !== "object") return null;
      const row = data as Record<string, unknown>;
      const contractorUserId = typeof row.contractor_user_id === "string" ? row.contractor_user_id : "";
      const method =
        row.method === "verified_ownership" || row.method === "new_specialist_account"
          ? row.method
          : null;
      const sessionGeneration =
        typeof row.session_generation === "number"
          ? row.session_generation
          : Number(row.session_generation);
      if (!method || !contractorUserId || !Number.isInteger(sessionGeneration))
        throw new Error("link_unreadable");
      const user = await admin.auth.admin.getUserById(contractorUserId);
      if (user.error || !user.data.user) throw user.error ?? new Error("link_unreadable");
      const link: SpecialistLinkRecord = {
        askSub,
        contractorUserId,
        method,
        sessionGeneration,
        revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
        appMetadata: user.data.user.app_metadata ?? {},
      };
      return link;
    },
    async writeLink(update) {
      const { data, error } = await admin
        .from("consumer_identity_links")
        .update({
          session_generation: update.sessionGeneration,
          revoked_before_at: update.revokedBeforeAt,
          revoked_at: update.revokedAt,
        })
        .eq("ask_sub", update.askSub)
        .is("revoked_at", null)
        .select("ask_sub");
      if (error || !Array.isArray(data) || data.length !== 1)
        throw error ?? new Error("link_write_failed");
    },
    async writeMetadata(contractorUserId, metadata) {
      const { error } = await admin.auth.admin.updateUserById(contractorUserId, {
        app_metadata: appMetadataWriteForGoTrueMerge(metadata),
      });
      if (error) throw error;
    },
    async globalSignOut(contractorUserId) {
      const { error } = await admin.rpc("mth_revoke_contractor_sessions", { p_user_id: contractorUserId });
      if (error) throw error;
    },
    async invalidateHandoffs(contractorUserId, nowIso) {
      const { data, error } = await admin
        .from("network_auth_handoffs")
        .update({ used_at: nowIso })
        .eq("user_id", contractorUserId)
        .is("used_at", null)
        .select("id");
      return contractorHandoffInvalidationCount(data, error);
    },
  };
}

/**
 * Production continuation redeem ports. A missing identity table fails closed.
 * This does not delete saved research and does not grant table access.
 */
export function productionConsumePorts(): ProductionConsumePorts {
  const admin = createAdminClient() as unknown as Admin;
  return {
    async tombstoneDecision(askSub, jti) {
      const subject = await lookupNormalized(
        admin,
        "consumer_identity_tombstones",
        "ask_sub_key",
        "ask_sub",
        askSub,
      );
      const jtiHit = await lookupNormalized(
        admin,
        "consumer_identity_tombstone_assertions",
        "jti_key",
        "jti",
        jti,
      );
      const decision = tombstoneConsumeDecision({
        askSub,
        jti,
        subjectError: subject.error,
        subjectRow: subject.data,
        jtiError: jtiHit.error,
        jtiRow: jtiHit.data,
      });
      if (decision === "replay") return "replay";
      if (decision === "clear") return "clear";
      return "error";
    },
    async linkRevocation(askSub) {
      const found = await admin
        .from("consumer_identity_links")
        .select("ask_sub, revoked_at")
        .ilike("ask_sub", identityIlikeExact(askSub))
        .maybeSingle();
      if (found.error) {
        if (isMissingDbRelation(found.error, "consumer_identity_links")) return "error";
        return "error";
      }
      if (!found.data || typeof found.data !== "object") return "absent";
      const revokedAt = (found.data as Record<string, unknown>).revoked_at;
      return typeof revokedAt === "string" && revokedAt.length > 0 ? "revoked" : "clear";
    },
    async matchingContractorAccount(email) {
      try {
        const found = await admin.rpc("mth_auth_email_exists", { p_email: email });
        if (found.error) return "error";
        return found.data === true ? "exists" : "absent";
      } catch {
        return "error";
      }
    },
    async provisionFirstAccount(askSub, email) {
      const held: { askSub: string; token: string } = { askSub: "", token: "" };
      try {
        const result = await provisionSpecialist(
          {
            acquireLease: async (subject) => {
              const token = randomUUID();
              const acquired = await admin.rpc("mth_acquire_provision_lease", {
                p_ask_sub: subject,
                p_lease_token: token,
                p_ttl_seconds: 30,
              });
              if (acquired.error) throw acquired.error;
              if (acquired.data !== true) return "busy";
              held.askSub = subject;
              held.token = token;
              return "acquired";
            },
            releaseLease: async (subject) => {
              if (held.askSub !== subject || held.token.length === 0) return;
              try {
                await admin
                  .from("mth_provision_leases")
                  .delete()
                  .eq("ask_sub", subject)
                  .eq("lease_token", held.token);
              } catch {
                // The lease expires on its own. Release failure must not hide a linked account.
              }
              held.askSub = "";
              held.token = "";
            },
            findLink: async (subject) => {
              const row = await admin
                .from("consumer_identity_links")
                .select("contractor_user_id, revoked_at")
                .eq("ask_sub", subject)
                .maybeSingle();
              if (row.error) throw row.error;
              if (!row.data || typeof row.data !== "object") return null;
              const record = row.data as Record<string, unknown>;
              const contractorUserId =
                typeof record.contractor_user_id === "string" ? record.contractor_user_id : "";
              if (!contractorUserId) throw new Error("link_unreadable");
              return {
                contractorUserId,
                revokedAt: typeof record.revoked_at === "string" ? record.revoked_at : null,
              };
            },
            findProvisionedUser: async (subject) => {
              const found = await admin.rpc("mth_find_provisioned_user_by_ask_sub", {
                p_ask_sub: subject,
              });
              if (found.error) throw found.error;
              return typeof found.data === "string" ? found.data : null;
            },
            createUser: async ({ askSub: subject }) => {
              const collision = await admin.rpc("mth_auth_email_exists", { p_email: email });
              if (collision.error) throw collision.error;
              if (collision.data === true) throw new ExistingContractorAccountError();
              const created = await admin.auth.admin.createUser({
                email,
                email_confirm: true,
                app_metadata: { mth_provision_ask_sub: subject, session_generation: 0 },
              });
              if (created.error || !created.data.user?.id) {
                const message = created.error?.message ?? "";
                if (/already|exists|duplicate|registered/i.test(message))
                  throw new ExistingContractorAccountError();
                throw created.error ?? new Error("create_user_failed");
              }
              return { id: created.data.user.id };
            },
            deleteUser: async (id) => {
              const removed = await admin.auth.admin.deleteUser(id);
              if (removed.error) throw removed.error;
            },
            linkAccount: async (subject, contractorUserId) => {
              const linked = await admin.rpc("mth_link_new_specialist_account", {
                p_ask_sub: subject,
                p_contractor_user_id: contractorUserId,
                p_now: new Date().toISOString(),
              });
              if (linked.error || typeof linked.data !== "string")
                throw linked.error ?? new Error("link_failed");
              return { canonicalContractorUserId: linked.data };
            },
            delay: (attempt) => new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1))),
          },
          askSub,
        );
        if (!result.ok) return result.reason === "LINK_REVOKED" ? "revoked" : "error";
        return "ready";
      } catch (error) {
        if (error instanceof ExistingContractorAccountError) return "email_exists";
        return "error";
      }
    },
    async consumeJti(askSub, jti, expiresAt) {
      const { data, error } = await admin
        .from("consumed_assertions")
        .insert({
          jti,
          ask_sub: askSub,
          audience: PRODUCTION_CONTRACTOR_AUDIENCE,
          expires_at: expiresAt,
        })
        .select("jti");
      if (error?.code === "23505") return "replay";
      if (error || !Array.isArray(data) || data.length !== 1) return "error";
      return "new";
    },
  };
}

/**
 * Standard GoTrue generateLink + verifyOtp session after a successful redeem.
 * Revoked and tombstoned links are refused here so cookies are never set.
 */
export function productionSessionIssuePorts(): ConsumeSessionIssuePorts {
  const admin = createAdminClient() as unknown as Admin;
  return {
    async loadActiveLink(askSub) {
      const subject = await lookupNormalized(
        admin,
        "consumer_identity_tombstones",
        "ask_sub_key",
        "ask_sub",
        askSub,
      );
      if (subject.error) {
        if (
          !isMissingDbRelation(subject.error, "consumer_identity_tombstones") &&
          !isMissingIdentityColumn(subject.error)
        ) {
          return { ok: false, reason: "error" };
        }
      } else if (subject.data) {
        return { ok: false, reason: "tombstoned" };
      }
      const found = await admin
        .from("consumer_identity_links")
        .select("ask_sub, contractor_user_id, method, session_generation, revoked_at")
        .eq("ask_sub", askSub)
        .maybeSingle();
      if (found.error) return { ok: false, reason: "error" };
      if (!found.data || typeof found.data !== "object") return { ok: false, reason: "missing" };
      const row = found.data as Record<string, unknown>;
      if (typeof row.revoked_at === "string" && row.revoked_at.length > 0) {
        return { ok: false, reason: "revoked" };
      }
      const contractorUserId = typeof row.contractor_user_id === "string" ? row.contractor_user_id : "";
      const sessionGeneration =
        typeof row.session_generation === "number"
          ? row.session_generation
          : Number(row.session_generation);
      if (!contractorUserId || !Number.isInteger(sessionGeneration))
        return { ok: false, reason: "error" };
      const user = await admin.auth.admin.getUserById(contractorUserId);
      if (user.error || !user.data.user) return { ok: false, reason: "error" };
      return {
        ok: true,
        link: {
          contractorUserId,
          sessionGeneration,
          appMetadata: user.data.user.app_metadata ?? {},
        },
      };
    },
    async writeAppMetadata(contractorUserId, metadata) {
      const { error } = await admin.auth.admin.updateUserById(contractorUserId, {
        app_metadata: appMetadataWriteForGoTrueMerge(metadata),
      });
      return error ? "error" : "ok";
    },
    async mintAndVerify({ contractorUserId, sessionGeneration }) {
      const url = getSupabaseUrl();
      const anon = getSupabaseAnonKey();
      if (!url || !anon) return { ok: false };
      const user = await admin.auth.admin.getUserById(contractorUserId);
      const email = user.data.user?.email;
      if (user.error || !email) return { ok: false };
      const minted = await admin.auth.admin.generateLink({ type: "magiclink", email });
      const tokenHash = minted.data?.properties?.hashed_token;
      const verificationType = minted.data?.properties?.verification_type || "magiclink";
      if (minted.error || !tokenHash) return { ok: false };
      const cookies: SessionCookie[] = [];
      const supabase = createServerClient(url, anon, {
        cookies: {
          getAll: () => [],
          setAll(cookiesToSet) {
            for (const cookie of cookiesToSet) {
              cookies.push({
                name: cookie.name,
                value: cookie.value,
                options: cookie.options as Record<string, unknown> | undefined,
              });
            }
          },
        },
      });
      const type = verificationType as EmailOtpType;
      let verified = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
      if (verified.error && type !== "email") {
        verified = await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash });
      }
      if (verified.error) return { ok: false };
      const sessionUser = (await supabase.auth.getUser()).data.user ?? verified.data.user;
      if (!sessionUser || sessionUser.id !== contractorUserId) return { ok: false };
      const raw = sessionUser.app_metadata?.session_generation;
      const claimed =
        typeof raw === "number" && Number.isInteger(raw)
          ? raw
          : typeof raw === "string" && /^[0-9]+$/.test(raw)
            ? Number(raw)
            : null;
      if (claimed !== sessionGeneration) return { ok: false };
      return { ok: true, cookies, userId: sessionUser.id, sessionGeneration };
    },
  };
}
