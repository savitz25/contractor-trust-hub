import { NextResponse } from "next/server";
import { sendMagicLinkEmail } from "@/lib/auth/email";
import { allowMagicLinkRequest } from "@/lib/auth/request-link-limit";
import { createMagicLink } from "@/lib/auth/session";
import { abuseBucket, clientIp } from "@/lib/claim/start-core";
import { absoluteUrl } from "@/lib/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function genericResponse() {
  return NextResponse.json({
    ok: true,
    message: "If we can send a sign-in link to that address, it will arrive by email (expires in about 30 minutes).",
  });
}

export async function POST(request: Request) {
  let body: { email?: string };
  try {
    body = (await request.json()) as { email?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const email = (body.email || "").trim().toLowerCase();
  if (!email.includes("@")) {
    return NextResponse.json({ error: "Valid email required." }, { status: 400 });
  }

  if (!allowMagicLinkRequest(abuseBucket(clientIp(request.headers)), email)) {
    return genericResponse();
  }

  try {
    const { token } = await createMagicLink(email);
    const magicUrl = absoluteUrl(`/api/auth/verify?token=${encodeURIComponent(token)}`);
    try {
      await sendMagicLinkEmail({ to: email, magicUrl });
    } catch {
      console.error("[auth/request-link] email delivery failed");
    }
    return genericResponse();
  } catch (e) {
    console.error("[auth/request-link]", e);
    return NextResponse.json(
      {
        error:
          "Could not create sign-in link. Durable accounts require database migration 005 (Stage 5 tables).",
      },
      { status: 503 }
    );
  }
}
