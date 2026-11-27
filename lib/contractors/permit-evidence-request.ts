import { cache } from "react";
import { getConfirmedDbprPermitEvidence } from "@/lib/contractors/permit-evidence";

/**
 * Florida profiles render Activity and Permit Evidence in the same request.
 * Both sections ask for the same contractor. Next.js resolves `cache` to
 * React's server cache for these Server Components. The client build of
 * `cache` is a passthrough, so a plain Node process does not dedupe them.
 */
export const getConfirmedDbprPermitEvidenceForRequest = cache((contractorId: string) =>
  getConfirmedDbprPermitEvidence(contractorId)
);
