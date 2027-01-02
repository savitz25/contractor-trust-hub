/**
 * Shared production redeem and session issuance for specialist consume and arrive.
 * JSON consume keeps its own route. The browser arrive path calls this after its gates.
 * Failure and proof responses never mint a session.
 */
import {
  consumeSetCookies,
  issueConsumeSession,
  requestCookieNames,
  type ConsumeSessionIssuePorts,
  type SessionCookie,
} from "./specialist-identity-session";
import type { ProductionConsumePorts } from "./specialist-identity-production";

export type ProductionConsumeCompletion = {
  status: number;
  body: Record<string, unknown>;
  cookies: SessionCookie[];
};

export async function completeProductionSpecialistConsume(input: {
  body: unknown;
  env: Record<string, string | undefined>;
  cookieHeader: string | null;
  consumePorts?: ProductionConsumePorts;
  sessionPorts?: ConsumeSessionIssuePorts;
  nowMs?: number;
}): Promise<ProductionConsumeCompletion> {
  const { productionLinkingStatus, redeemProductionSpecialistAssertion } = await import(
    "./specialist-identity-production"
  );
  const gate = productionLinkingStatus(input.env);
  if (!gate.ok) {
    return { status: gate.status, body: { ok: false, reason: gate.reason }, cookies: [] };
  }
  try {
    const consumePorts =
      input.consumePorts ??
      (await import("./specialist-revocation-admin")).productionConsumePorts();
    const sessionPorts =
      input.sessionPorts ??
      (await import("./specialist-revocation-admin")).productionSessionIssuePorts();
    const result = await redeemProductionSpecialistAssertion(
      input.body,
      input.env,
      consumePorts,
      input.nowMs ?? Date.now(),
    );
    if (result.status !== 200) {
      return { status: result.status, body: result.body, cookies: [] };
    }
    const issued = await issueConsumeSession(result, sessionPorts);
    if (!issued.issued) {
      return { status: 503, body: { ok: false, reason: "session_unavailable" }, cookies: [] };
    }
    return {
      status: 200,
      body: result.body,
      cookies: consumeSetCookies({
        status: 200,
        incomingNames: requestCookieNames(input.cookieHeader),
        issued,
      }),
    };
  } catch {
    return { status: 503, body: { ok: false, reason: "identity_store_unavailable" }, cookies: [] };
  }
}
