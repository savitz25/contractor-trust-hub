import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Bounded overload response. It does not describe a contractor as missing
 * and it does not invent evidence counts.
 */
function unavailable(): NextResponse {
  return new NextResponse(
    "Contractor Trust Report is temporarily unavailable. Please try again shortly.",
    {
      status: 503,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
        "retry-after": "2",
        "x-robots-tag": "noindex, nofollow",
      },
    },
  );
}

export function GET(): NextResponse {
  return unavailable();
}

export function HEAD(): NextResponse {
  return new NextResponse(null, {
    status: 503,
    headers: {
      "cache-control": "no-store",
      "retry-after": "2",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
