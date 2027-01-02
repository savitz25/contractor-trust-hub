export const ASK_MY_TRUSTHUB_URL = "https://www.asktrusthub.com/my";

const RESTART_FROM_ASK =
  "Start again from Ask Trust Hub's My TrustHub menu. You can also sign in on Contractor Trust Hub.";

export const HANDOFF_ERROR_COPY: Record<string, { title: string; body: string }> = {
  linking_disabled: {
    title: "Ask sign-in is turned off",
    body: "Contractor Trust Hub is not accepting Ask Trust Hub sign-in right now. You can return to Ask Trust Hub or sign in on Contractor Trust Hub.",
  },
  linking_unconfigured: {
    title: "Ask sign-in is not ready",
    body: "Contractor Trust Hub could not verify an Ask Trust Hub sign-in. You can return to Ask Trust Hub or sign in on Contractor Trust Hub.",
  },
  origin_rejected: {
    title: "This sign-in did not come from Ask Trust Hub",
    body: `The sign-in request was refused because it did not start on Ask Trust Hub. ${RESTART_FROM_ASK}`,
  },
  cookie_missing: {
    title: "This Ask sign-in needs to be started again",
    body: RESTART_FROM_ASK,
  },
  cookie_mismatch: {
    title: "This browser does not match the Ask sign-in",
    body: `This sign-in does not match the browser that started it. ${RESTART_FROM_ASK}`,
  },
  browser_mismatch: {
    title: "The Ask sign-in does not match this browser",
    body: `The Ask Trust Hub sign-in does not match this browser. ${RESTART_FROM_ASK}`,
  },
  expired: {
    title: "The Ask sign-in expired",
    body: `That Ask Trust Hub sign-in is no longer valid. ${RESTART_FROM_ASK}`,
  },
  replayed: {
    title: "The Ask sign-in was already used",
    body: `That Ask Trust Hub sign-in can be used only once. ${RESTART_FROM_ASK}`,
  },
  signature_rejected: {
    title: "The Ask sign-in could not be verified",
    body: `Contractor Trust Hub could not verify the Ask Trust Hub sign-in. ${RESTART_FROM_ASK}`,
  },
  audience_rejected: {
    title: "The Ask sign-in was not issued for Contractor Trust Hub",
    body: `That Ask Trust Hub sign-in was not issued for this site. ${RESTART_FROM_ASK}`,
  },
  issuer_rejected: {
    title: "The Ask sign-in was not issued by Ask Trust Hub",
    body: `That sign-in was not issued by Ask Trust Hub. ${RESTART_FROM_ASK}`,
  },
  claims_rejected: {
    title: "The Ask sign-in was incomplete",
    body: `Contractor Trust Hub could not read that Ask Trust Hub sign-in. ${RESTART_FROM_ASK}`,
  },
  revoked: {
    title: "This Ask link was revoked",
    body: "The linked Ask Trust Hub account is revoked on Contractor Trust Hub. Sign in on Contractor Trust Hub, or return to Ask Trust Hub.",
  },
  proof_required: {
    title: "An existing Contractor account needs a separate sign-in",
    body: "A Contractor Trust Hub account already uses this email. Ask sign-in will not attach that account. Sign in on Contractor Trust Hub, or return to Ask Trust Hub.",
  },
  conflict: {
    title: "An existing Contractor account needs a separate sign-in",
    body: "A Contractor Trust Hub account already uses this email. Ask sign-in will not attach that account. Sign in on Contractor Trust Hub, or return to Ask Trust Hub.",
  },
  email_unverified: {
    title: "Ask needs a verified email",
    body: "Ask Trust Hub did not provide a verified email for this sign-in. Return to Ask Trust Hub, or sign in on Contractor Trust Hub.",
  },
  session_unavailable: {
    title: "Contractor could not start a session",
    body: `The Ask Trust Hub sign-in was accepted, but Contractor Trust Hub could not start a session. ${RESTART_FROM_ASK}`,
  },
  identity_store_unavailable: {
    title: "Contractor could not finish the Ask sign-in",
    body: "Contractor Trust Hub could not finish the Ask Trust Hub sign-in. Try again later from Ask Trust Hub, or sign in on Contractor Trust Hub.",
  },
};

export function handoffErrorCopy(reason: string | null | undefined): { title: string; body: string } {
  if (reason && Object.hasOwn(HANDOFF_ERROR_COPY, reason)) return HANDOFF_ERROR_COPY[reason];
  return {
    title: "Ask sign-in did not finish",
    body: `Contractor Trust Hub could not complete the Ask Trust Hub sign-in. ${RESTART_FROM_ASK}`,
  };
}
