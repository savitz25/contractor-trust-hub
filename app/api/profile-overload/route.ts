import { profileOverloadResponse } from "@/lib/seo/profile-overload-http";

export const dynamic = "force-dynamic";

/**
 * Direct alias for clients that already call this path.
 * Profile responses do not redirect here: robots.txt disallows /api/.
 */
export function GET() {
  return profileOverloadResponse("GET", "text");
}

export function HEAD() {
  return profileOverloadResponse("HEAD", "text");
}
