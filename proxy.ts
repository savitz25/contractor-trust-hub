import { type NextRequest, NextResponse } from "next/server";
import { normalizedPublishedStatePath } from "@/lib/seo/published-state-path";
import {
  PROFILE_RENDER_HEADER,
  PROFILE_SHELL_HEADER,
  profileDocumentPath,
} from "@/lib/seo/profile-overload-marker";
import { updateSession } from "@/lib/supabase/middleware";

function contractorSlug(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || parts[0] !== "contractors") return null;
  return parts[1];
}

export async function proxy(request: NextRequest) {
  const nextPath = normalizedPublishedStatePath(request.nextUrl.pathname);
  if (nextPath) {
    const url = request.nextUrl.clone();
    url.pathname = nextPath;
    return NextResponse.redirect(url, 308);
  }

  const slug = contractorSlug(request.nextUrl.pathname);
  if (slug && (request.method === "GET" || request.method === "HEAD")) {
    // The document route fetches the page with this header so the rewrite does not loop.
    if (request.headers.get(PROFILE_RENDER_HEADER) !== "1") {
      const url = request.nextUrl.clone();
      url.pathname = profileDocumentPath(slug);
      const headers = new Headers(request.headers);
      headers.delete(PROFILE_RENDER_HEADER);
      headers.set(PROFILE_SHELL_HEADER, "1");
      return NextResponse.rewrite(url, { request: { headers } });
    }
  }

  return updateSession(request);
}

export const config = {
  matcher: [
    // Keep /api/* on this matcher so updateSession can refresh existing sb-*
    // cookies. Exclude specialist-identity so begin/arrive/consume/revoke never inherit
    // leftover Account A cookies from middleware refresh.
    "/((?!_next/static|_next/image|favicon.ico|api/specialist-identity(?:/|$)).*)",
  ],
};
