import { NextResponse } from "next/server";

import { beginSpecialistHandoff } from "@/lib/my-contractor/linking/specialist-identity-handoff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function applyCookie(
  response: NextResponse,
  name: string,
  value: string,
  options?: Record<string, unknown>,
) {
  const sameSiteRaw = options?.sameSite;
  const sameSite =
    sameSiteRaw === true
      ? "strict"
      : sameSiteRaw === false
        ? undefined
        : ((sameSiteRaw as "lax" | "strict" | "none" | undefined) ?? "lax");
  response.cookies.set({
    name,
    value,
    path: typeof options?.path === "string" ? options.path : "/",
    sameSite,
    secure: typeof options?.secure === "boolean" ? options.secure : true,
    httpOnly: typeof options?.httpOnly === "boolean" ? options.httpOnly : true,
    maxAge: typeof options?.maxAge === "number" ? options.maxAge : undefined,
  });
}

export async function GET(request: Request) {
  const result = beginSpecialistHandoff({ requestUrl: request.url, env: process.env });
  const response = NextResponse.redirect(result.location, result.status);
  for (const [key, value] of Object.entries(result.headers)) {
    response.headers.set(key, value);
  }
  for (const cookie of result.cookies) {
    applyCookie(response, cookie.name, cookie.value, cookie.options);
  }
  return response;
}
