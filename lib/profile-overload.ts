import { DbOverloadError, isDbCapacityError, type DbOverloadReason } from "@/lib/db";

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
 * Logging does not set the HTTP status. The profile document route does that
 * from the rendered marker, because a thrown page error cannot.
 */
export function noteProfileOverload(err: unknown, route: string = PROFILE_ROUTE): void {
  const safeRoute = route === PROFILE_ROUTE ? route : PROFILE_ROUTE;
  console.info(`[overload] reason=${overloadReason(err)} route=${safeRoute}`);
}

/**
 * Record profile overload and keep rendering. Callers return the marker
 * instead of throwing. This does not redirect and it does not call notFound().
 */
export function profileOverloaded(err?: unknown): void {
  noteProfileOverload(err);
}
