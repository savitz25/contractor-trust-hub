import { NextResponse } from "next/server";

import { supabaseAuthCookieNames } from "@/lib/supabase/auth-cookies";
import {
  executeSpecialistRevocationFromRequest,
  productionRevokeVerifier,
  type RevocationPorts,
} from "@/lib/my-contractor/linking/specialist-revocation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function POST(request: Request) {
  if (
    process.env.VERCEL_ENV !== "production" &&
    process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC === "local-test"
  ) {
    const body = await request.json().catch(() => null);
    const { postSpecialistSessionRevoke } = await import(
      "@/lib/my-contractor/linking/specialist-identity-endpoint"
    );
    const result = postSpecialistSessionRevoke(body, process.env);
    return NextResponse.json(result.body, { status: result.status, headers: NO_STORE });
  }

  const body = await request.json().catch(() => null);
  const verifier = productionRevokeVerifier(process.env);
  const ports = verifier
    ? (
        await import("@/lib/my-contractor/linking/specialist-revocation-admin")
      ).productionRevocationPorts()
    : unavailablePorts();
  const result = await executeSpecialistRevocationFromRequest({ body, verifier, ports });
  const response = NextResponse.json(result.body, { status: result.status, headers: NO_STORE });
  if (result.clearAuthCookies) {
    const header = request.headers.get("cookie") ?? "";
    const names = header
      .split(";")
      .map((part) => part.trim().split("=")[0] ?? "")
      .filter((name) => name.length > 0);
    for (const name of supabaseAuthCookieNames(names)) {
      response.cookies.set(name, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        sameSite: "lax",
        secure: true,
      });
    }
  }
  return response;
}

function unavailablePorts(): RevocationPorts {
  const refuse = async () => {
    throw new Error("revocation_ports_unavailable");
  };
  return {
    consumeAssertion: refuse,
    readLink: refuse,
    writeLink: refuse,
    writeMetadata: refuse,
    globalSignOut: refuse,
    invalidateHandoffs: refuse,
  };
}
