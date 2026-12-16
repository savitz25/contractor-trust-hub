import { NextResponse } from "next/server";

const TEXT = "Contractor Trust Report is temporarily unavailable. Please try again shortly.";

const HTML = `<!doctype html><html lang="en"><head><meta name="robots" content="noindex, nofollow"><title>Temporarily unavailable</title></head><body>${TEXT}</body></html>`;

/**
 * Bounded overload document. It is not a missing profile and it carries no
 * evidence counts. Profile renders do not redirect here.
 */
export function profileOverloadResponse(method: "GET" | "HEAD", body: "html" | "text"): NextResponse {
  const headers = {
    "cache-control": "no-store",
    "content-type": body === "html" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
    "retry-after": "2",
    "x-robots-tag": "noindex, nofollow",
  };
  if (method === "HEAD") return new NextResponse(null, { status: 503, headers });
  return new NextResponse(body === "html" ? HTML : TEXT, { status: 503, headers });
}
