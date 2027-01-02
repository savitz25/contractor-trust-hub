import "server-only";

import { cookies } from "next/headers";

import {
  classifyIdentityLinkRead,
  customerResearchDecisionFromLink,
  linkReadWhenIdentityReaderUnavailable,
  type LinkRead,
} from "@/lib/my-contractor/linking/session-generation";
import {
  classifyAuthSessionRead,
  classifyRevocationForSilentEntry,
  hasSpecialistAuthCookie,
  type SilentEntrySession,
  type SilentEntryVerifiedUser,
} from "@/lib/my-contractor/silent-entry";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Verified specialist session for silent entry.
 * A missing auth cookie is signed out without calling getUser.
 * Revocation uses the existing customer-research matrix.
 * This reader does not sign the user out.
 */
export async function readSilentEntrySession(): Promise<SilentEntrySession> {
  const jar = await cookies();
  const cookiePresent = hasSpecialistAuthCookie(jar.getAll().map((cookie) => cookie.name));
  if (!cookiePresent) {
    return { state: "signed-out", reason: "missing" };
  }

  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch {
    return { state: "indeterminate", reason: "session_unread" };
  }

  let user: SilentEntryVerifiedUser | null = null;
  let failure: unknown = null;
  try {
    const result = await supabase.auth.getUser();
    const account = result.data.user;
    user = account
      ? { id: account.id, email: account.email, app_metadata: account.app_metadata }
      : null;
    failure = result.error;
  } catch (thrown) {
    const classified = classifyAuthSessionRead({ cookiePresent: true, userPresent: false, thrown });
    if (classified.outcome === "signed-out") return { state: "signed-out", reason: classified.reason };
    return { state: "indeterminate", reason: "session_unread" };
  }

  const classified = classifyAuthSessionRead({
    cookiePresent: true,
    userPresent: user != null,
    error: failure,
  });
  if (classified.outcome === "signed-out") return { state: "signed-out", reason: classified.reason };
  if (classified.outcome !== "continue" || !user) {
    return { state: "indeterminate", reason: "session_unread" };
  }

  try {
    const decision = customerResearchDecisionFromLink(
      user.app_metadata,
      await readContractorIdentityLink(user.id),
      await readAccessIat(supabase),
    );
    const revocation = classifyRevocationForSilentEntry(decision);
    if (revocation.state === "verified") return { state: "verified", user };
    return revocation;
  } catch {
    return { state: "indeterminate", reason: "revocation_unread" };
  }
}

function readJwtIat(accessToken: string | undefined): number | null {
  if (!accessToken) return null;
  const part = accessToken.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { iat?: unknown };
    return typeof json.iat === "number" && Number.isInteger(json.iat) ? json.iat : null;
  } catch {
    return null;
  }
}

async function readAccessIat(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<number | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return readJwtIat(data.session?.access_token);
  } catch {
    return null;
  }
}

async function readContractorIdentityLink(userId: string): Promise<LinkRead> {
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return linkReadWhenIdentityReaderUnavailable();
  }
  try {
    const { data, error } = await (admin as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (column: string, value: string) => {
            maybeSingle: () => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
          };
        };
      };
    })
      .from("consumer_identity_links")
      .select("method, revoked_at, session_generation, revoked_before_at")
      .eq("contractor_user_id", userId)
      .maybeSingle();
    return classifyIdentityLinkRead({ data, error });
  } catch {
    return "query_failed";
  }
}
