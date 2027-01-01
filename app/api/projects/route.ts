import { NextResponse } from "next/server";
import { createProjectOnServer } from "@/lib/projects/create-server";
import {
  PROJECT_CREATE_IDEMPOTENCY_HEADER,
  normalizeProjectCreateIdempotencyKey,
} from "@/lib/projects/idempotency";
import type { CreateProjectInput } from "@/lib/projects/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Guest-safe project create. Persistence stays on the device; this route only
 *  assigns one project per client idempotency key so a double submit cannot
 *  mint two server records. No database write. */
export async function POST(request: Request) {
  let body: CreateProjectInput;
  try {
    body = (await request.json()) as CreateProjectInput;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const headerKey = normalizeProjectCreateIdempotencyKey(
    request.headers.get(PROJECT_CREATE_IDEMPOTENCY_HEADER),
  );
  const bodyKey = normalizeProjectCreateIdempotencyKey(body.idempotencyKey);
  const idempotencyKey = headerKey ?? bodyKey;
  if (!idempotencyKey) {
    return NextResponse.json({ error: "idempotency_key_required" }, { status: 400 });
  }

  const result = createProjectOnServer({ ...body, idempotencyKey });
  if (!result.ok) {
    const status = result.error === "idempotency_conflict" ? 409 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ project: result.project, replayed: result.replayed });
}
