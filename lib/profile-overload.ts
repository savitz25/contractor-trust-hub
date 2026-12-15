import { redirect } from "next/navigation";
import { isDbCapacityError } from "@/lib/db";

/** Same-origin target whose response is HTTP 503, no-store, and not a profile. */
export const PROFILE_OVERLOAD_PATH = "/api/profile-overload";

/**
 * Session-slot refusal and the local checkout line are overload.
 * A missing row, a SQLSTATE, and a statement timeout are not.
 */
export function isProfileOverloadError(err: unknown): boolean {
  return isDbCapacityError(err);
}

/**
 * Leave the profile URL with a temporary redirect to a 503.
 * Fetch and browser clients follow it. This is never notFound().
 */
export function profileOverloaded(): never {
  redirect(PROFILE_OVERLOAD_PATH);
}
