/**
 * Browser-bound Ask-to-Contractor specialist handoff.
 * Begin stores only a hash of the nonce. Arrive binds that cookie to the posted
 * nonce before the same production redeem and session issuance as consume.
 * The raw nonce is never written to a cookie.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import {
  completeProductionSpecialistConsume,
  type ProductionConsumeCompletion,
} from "./specialist-identity-complete";
import {
  productionLinkingStatus,
  type ProductionConsumePorts,
} from "./specialist-identity-production";
import type { ConsumeSessionIssuePorts, SessionCookie } from "./specialist-identity-session";

export const HANDOFF_NONCE_COOKIE = "__Host-cth-handoff-nonce";
export const ASK_HANDOFF_ORIGIN = "https://www.asktrusthub.com";
export const ASK_MINT_URL = "https://www.asktrusthub.com/my/specialist-continue/mint";
export const HANDOFF_SUCCESS_PATH = "/my-contractor";
export const HANDOFF_ERROR_PATH = "/my-contractor/handoff-error";
export const HANDOFF_NONCE_MAX_AGE = 120;
export const HANDOFF_TEST_ORIGIN_ENV = "CONTRACTOR_SPECIALIST_HANDOFF_TEST_ORIGIN";

export const HANDOFF_NONCE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
  maxAge: HANDOFF_NONCE_MAX_AGE,
};

export const CLEAR_HANDOFF_NONCE_COOKIE = {
  name: HANDOFF_NONCE_COOKIE,
  value: "",
  options: {
    httpOnly: true,
    secure: true,
    sameSite: "none" as const,
    path: "/",
    maxAge: 0,
  },
};

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
};

export type HandoffCookie = {
  name: string;
  value: string;
  options?: Record<string, unknown>;
};

export type BeginHandoffResult = {
  status: 303;
  location: string;
  cookies: HandoffCookie[];
  headers: Record<string, string>;
};

export type ArriveHandoffResult = {
  status: 303;
  location: string;
  cookies: HandoffCookie[];
  headers: Record<string, string>;
  reason: string | null;
};

export function handoffNonceHash(nonce: string): string {
  return createHash("sha256").update(nonce).digest("hex");
}

export function createHandoffNonce(): string {
  return randomBytes(32).toString("base64url");
}

export function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function productionHandoffEnabled(env: Record<string, string | undefined>): boolean {
  return env.CONTRACTOR_SPECIALIST_HANDOFF_ENABLED === "true";
}

export function allowedArriveOrigin(
  origin: string | null,
  env: Record<string, string | undefined>,
): boolean {
  if (origin === ASK_HANDOFF_ORIGIN) return true;
  if (env.VERCEL_ENV === "production" || env.NODE_ENV === "production") return false;
  const override = env[HANDOFF_TEST_ORIGIN_ENV]?.trim() ?? "";
  return override.length > 0 && origin === override;
}

export function readCookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) === name) {
      const value = trimmed.slice(eq + 1);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export function unpackArriveAssertion(fields: {
  assertion: string | null;
  signature: string | null;
}): { assertion: string; signature: string } | null {
  if (fields.assertion && fields.signature) {
    return { assertion: fields.assertion, signature: fields.signature };
  }
  if (!fields.assertion) return null;
  try {
    const parsed = JSON.parse(fields.assertion) as { assertion?: unknown; signature?: unknown };
    if (
      typeof parsed?.assertion === "string" &&
      parsed.assertion.length > 0 &&
      typeof parsed?.signature === "string" &&
      parsed.signature.length > 0
    ) {
      return { assertion: parsed.assertion, signature: parsed.signature };
    }
  } catch {
    return null;
  }
  return null;
}

export function handoffErrorLocation(reason: string): string {
  return `${HANDOFF_ERROR_PATH}?reason=${encodeURIComponent(reason)}`;
}

export function beginSpecialistHandoff(input: {
  requestUrl: string;
  env: Record<string, string | undefined>;
  nonce?: string;
}): BeginHandoffResult {
  const url = new URL(input.requestUrl);
  const gate = productionLinkingStatus(input.env);
  if (!gate.ok || url.searchParams.get("return") !== "ask") {
    const reason = !gate.ok ? gate.reason : "claims_rejected";
    return {
      status: 303,
      location: new URL(handoffErrorLocation(reason), input.requestUrl).toString(),
      cookies: [],
      headers: { ...NO_STORE_HEADERS },
    };
  }
  const nonce = input.nonce ?? createHandoffNonce();
  const mint = new URL(ASK_MINT_URL);
  mint.searchParams.set("hub", "contractor");
  mint.searchParams.set("nonce", nonce);
  return {
    status: 303,
    location: mint.toString(),
    cookies: [
      {
        name: HANDOFF_NONCE_COOKIE,
        value: handoffNonceHash(nonce),
        options: { ...HANDOFF_NONCE_COOKIE_OPTIONS },
      },
    ],
    headers: { ...NO_STORE_HEADERS },
  };
}

export async function arriveSpecialistHandoff(input: {
  request: Request;
  env: Record<string, string | undefined>;
  consumePorts?: ProductionConsumePorts;
  sessionPorts?: ConsumeSessionIssuePorts;
  nowMs?: number;
  complete?: (body: unknown) => Promise<ProductionConsumeCompletion>;
}): Promise<ArriveHandoffResult> {
  const fail = (reason: string): ArriveHandoffResult => ({
    status: 303,
    location: new URL(handoffErrorLocation(reason), input.request.url).toString(),
    cookies: [{ ...CLEAR_HANDOFF_NONCE_COOKIE, options: { ...CLEAR_HANDOFF_NONCE_COOKIE.options } }],
    headers: { ...NO_STORE_HEADERS },
    reason,
  });

  if (!allowedArriveOrigin(input.request.headers.get("origin"), input.env)) {
    return fail("origin_rejected");
  }
  if (!productionHandoffEnabled(input.env)) {
    return fail("linking_disabled");
  }

  const form = await readArriveForm(input.request);
  const nonce = form.nonce;
  const cookie = readCookieValue(input.request.headers.get("cookie"), HANDOFF_NONCE_COOKIE);
  if (!cookie) return fail("cookie_missing");
  if (!nonce) return fail("cookie_mismatch");
  const postedHash = handoffNonceHash(nonce);
  if (!hashesEqual(cookie, postedHash)) return fail("cookie_mismatch");

  const unpacked = unpackArriveAssertion(form);
  if (!unpacked) return fail("claims_rejected");

  const complete =
    input.complete ??
    ((body: unknown) =>
      completeProductionSpecialistConsume({
        body,
        env: input.env,
        cookieHeader: input.request.headers.get("cookie"),
        consumePorts: input.consumePorts,
        sessionPorts: input.sessionPorts,
        nowMs: input.nowMs,
      }));
  const redeemed = await complete({
    assertion: unpacked.assertion,
    signature: unpacked.signature,
    nonceCookie: nonce,
  });
  if (redeemed.status !== 200) {
    const reason = typeof redeemed.body.reason === "string" ? redeemed.body.reason : "claims_rejected";
    return fail(reason);
  }
  return {
    status: 303,
    location: new URL(HANDOFF_SUCCESS_PATH, input.request.url).toString(),
    cookies: [
      { ...CLEAR_HANDOFF_NONCE_COOKIE, options: { ...CLEAR_HANDOFF_NONCE_COOKIE.options } },
      ...redeemed.cookies,
    ],
    headers: { ...NO_STORE_HEADERS },
    reason: null,
  };
}

async function readArriveForm(request: Request): Promise<{
  assertion: string | null;
  signature: string | null;
  nonce: string | null;
}> {
  const empty = { assertion: null, signature: null, nonce: null };
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      return {
        assertion: formString(form.get("assertion")),
        signature: formString(form.get("signature")),
        nonce: formString(form.get("nonce")),
      };
    }
    const text = await request.text();
    const params = new URLSearchParams(text);
    return {
      assertion: formString(params.get("assertion")),
      signature: formString(params.get("signature")),
      nonce: formString(params.get("nonce")),
    };
  } catch {
    return empty;
  }
}

function formString(value: FormDataEntryValue | string | null): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function applyHandoffCookies(
  setCookie: (cookie: SessionCookie) => void,
  cookies: readonly HandoffCookie[],
) {
  for (const cookie of cookies) {
    setCookie(cookie);
  }
}
