import { NextResponse } from "next/server";
import { isOpaqueAccountId } from "@/lib/my-contractor/device-partition";
import { createSignedInProjectId } from "@/lib/projects/create-server";
import {
  PROJECT_CREATE_IDEMPOTENCY_HEADER,
  normalizeProjectCreateIdempotencyKey,
} from "@/lib/projects/idempotency";
import { createClientIfConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

async function signedInUserId(): Promise<string | null> {
  try {
    const supabase = await createClientIfConfigured();
    if (!supabase) return null;
    const { data } = await supabase.auth.getUser();
    const userId = data.user?.id ?? "";
    return isOpaqueAccountId(userId) ? userId : null;
  } catch {
    return null;
  }
}

function json(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: PRIVATE_HEADERS });
}

/** Signed-in idempotency only. Guests never persist here. No database write. */
export async function POST(request: Request) {
  const userId = await signedInUserId();
  if (!userId) {
    return json({ error: "Sign in required." }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Invalid JSON." }, 400);
  }

  const record = body as { idempotencyKey?: unknown };
  const headerKey = normalizeProjectCreateIdempotencyKey(
    request.headers.get(PROJECT_CREATE_IDEMPOTENCY_HEADER),
  );
  const bodyKey = normalizeProjectCreateIdempotencyKey(record.idempotencyKey);
  const idempotencyKey = headerKey ?? bodyKey;
  if (!idempotencyKey) {
    return json({ error: "idempotency_key_required" }, 400);
  }

  const result = createSignedInProjectId({ userId, idempotencyKey });
  if (!result.ok) {
    return json({ error: result.error }, result.error === "sign_in_required" ? 401 : 400);
  }
  return json({ project: { id: result.projectId }, replayed: result.replayed }, 200);
}
