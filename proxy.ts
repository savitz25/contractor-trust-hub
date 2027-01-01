import { type NextRequest, NextResponse } from "next/server";
import { normalizedPublishedStatePath } from "@/lib/seo/published-state-path";
import {
  PROFILE_RENDER_HEADER,
  PROFILE_SHELL_HEADER,
  profileDocumentPath,
} from "@/lib/seo/profile-overload-marker";

function contractorSlug(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || parts[0] !== "contractors") return null;
  return parts[1];
}

export function proxy(request: NextRequest) {
  const nextPath = normalizedPublishedStatePath(request.nextUrl.pathname);
  if (nextPath) {
    const url = request.nextUrl.clone();
    url.pathname = nextPath;
    return NextResponse.redirect(url, 308);
  }

  const slug = contractorSlug(request.nextUrl.pathname);
  if (!slug || (request.method !== "GET" && request.method !== "HEAD")) {
    return NextResponse.next();
  }
  // The document route fetches the page with this header so the rewrite does not loop.
  if (request.headers.get(PROFILE_RENDER_HEADER) === "1") {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.pathname = profileDocumentPath(slug);
  const headers = new Headers(request.headers);
  headers.delete(PROFILE_RENDER_HEADER);
  headers.set(PROFILE_SHELL_HEADER, "1");
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  matcher: ["/:path", "/contractors/:slug"],
};
