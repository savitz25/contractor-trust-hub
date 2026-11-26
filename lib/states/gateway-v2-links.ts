/**
 * Verify links for the V2 pilot follow EVIDENCE_STATES live.
 * A false live flag omits the link. This file does not change the flag.
 */
import { getStateBySlug, verifyPathFor } from "@/lib/states/config";
import { getStateGatewayV2 } from "@/lib/states/gateway-v2";

export function pilotVerifyHref(slug: string): string | null {
  const record = getStateGatewayV2(slug);
  if (!record?.pilot || !record.evidenceSlug) return null;
  const evidence = getStateBySlug(record.evidenceSlug);
  if (!evidence?.live) return null;
  return verifyPathFor(evidence);
}
