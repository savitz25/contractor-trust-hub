import { type NextRequest } from "next/server";
import { profileOverloadResponse } from "@/lib/seo/profile-overload-http";
import {
  PROFILE_RENDER_HEADER,
  PROFILE_SHELL_HEADER,
  bodyMarksProfileOverload,
} from "@/lib/seo/profile-overload-marker";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

const DROP_RESPONSE_HEADERS = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-middleware-rewrite",
  "x-middleware-next",
  "x-middleware-refresh",
  "x-middleware-redirect",
]);

function forwardHeaders(src: Headers): Headers {
  const out = new Headers();
  src.forEach((value, key) => {
    if (DROP_RESPONSE_HEADERS.has(key) || key === "set-cookie") return;
    out.append(key, value);
  });
  const cookies = typeof src.getSetCookie === "function" ? src.getSetCookie() : [];
  for (const cookie of cookies) out.append("set-cookie", cookie);
  return out;
}

/**
 * The profile URL rewrites here. This route returns Next's own Response, which
 * Vercel copies onto the client response. The page renderer cannot: its error
 * path hardcodes HTTP 500. The inner fetch is the one profile render.
 */
async function renderProfile(request: NextRequest, slug: string, method: "GET" | "HEAD") {
  if (request.headers.get(PROFILE_SHELL_HEADER) !== "1") {
    return new Response(null, { status: 404 });
  }

  const url = request.nextUrl.clone();
  url.pathname = `/contractors/${encodeURIComponent(slug)}`;
  const headers = new Headers(request.headers);
  for (const key of [...headers.keys()]) {
    if (
      key === "host" ||
      key === "content-length" ||
      key === "transfer-encoding" ||
      key === "connection" ||
      key.startsWith("x-middleware-") ||
      key === PROFILE_SHELL_HEADER ||
      key === PROFILE_RENDER_HEADER
    ) {
      headers.delete(key);
    }
  }
  headers.set(PROFILE_RENDER_HEADER, "1");
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers.set("x-vercel-protection-bypass", bypass);

  const upstream = await fetch(url, {
    method: "GET",
    headers,
    redirect: "manual",
    cache: "no-store",
  });
  const body = new Uint8Array(await upstream.arrayBuffer());
  if (bodyMarksProfileOverload(body)) return profileOverloadResponse(method, "html");

  const responseHeaders = forwardHeaders(upstream.headers);
  if (method === "HEAD") return new Response(null, { status: upstream.status, headers: responseHeaders });
  return new Response(body, { status: upstream.status, headers: responseHeaders });
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return renderProfile(request, slug, "GET");
}

export async function HEAD(request: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return renderProfile(request, slug, "HEAD");
}
