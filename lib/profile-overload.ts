import { DbOverloadError, isDbCapacityError, type DbOverloadReason } from "@/lib/db";
import { installProfileOverloadStatus, markProfileOverloadResponse } from "@/lib/profile-overload-status";

installProfileOverloadStatus();

/** Profile URL only. Overload is not a second hop and not a missing profile. */
const PROFILE_ROUTE = "/contractors/[slug]";

/**
 * Session-slot refusal and the local checkout line are overload.
 * A missing row, a SQLSTATE, and a statement timeout are not.
 */
export function isProfileOverloadError(err: unknown): boolean {
  return isDbCapacityError(err);
}

type OverloadLogReason = DbOverloadReason | "capacity";

/** Reason enum only. Never the SQL text, the connection string, or the raw error. */
function overloadReason(err: unknown): OverloadLogReason {
  const reason = err instanceof DbOverloadError ? err.reason : "capacity";
  if (reason === "queue_full" || reason === "queue_wait" || reason === "pool_refused") return reason;
  return "capacity";
}

/**
 * One structured line. The route is the profile template, not a slug or a person.
 * This does not mark the response: generateMetadata must be able to log and
 * still return noindex metadata. profileOverloaded() does the mark.
 */
export function noteProfileOverload(err: unknown, route: string = PROFILE_ROUTE): void {
  const safeRoute = route === PROFILE_ROUTE ? route : PROFILE_ROUTE;
  console.info(`[overload] reason=${overloadReason(err)} route=${safeRoute}`);
}

/**
 * Stop the profile render. The HTTP status is set on this same response.
 * This does not redirect and it does not call notFound().
 */
export function profileOverloaded(err?: unknown): never {
  noteProfileOverload(err);
  markProfileOverloadResponse();
  if (err instanceof Error) throw err;
  throw new Error("profile overload");
}
