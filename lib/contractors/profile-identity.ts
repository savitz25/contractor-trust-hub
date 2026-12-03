import {
  boardShortLabel,
  evidenceSlugFromLicenseSource,
} from "@/lib/states/evidence-copy";

/**
 * Visible licensee / DBA lines and the only value allowed into Organization.legalName.
 * contractors.legal_name is the board's recorded licensee. It does not establish
 * the organization's official legal name, and neither does a DBA, display name,
 * or linked-entity name. organizationLegalName stays null until a field does.
 */
export type ProfileIdentityPresentation = {
  organizationLegalName: string | null;
  licenseeLabel: string | null;
  licenseeValue: string | null;
  doingBusinessAsLabel: string | null;
  doingBusinessAsValue: string | null;
};

function recordedValue(value: string | null | undefined): string | null {
  const trimmed = (value || "").trim();
  return trimmed ? trimmed : null;
}

/** Board phrase only when the primary license source is a known register. Unknown sources stay unlabeled. */
function sourceSpecificBoard(
  licenses: ReadonlyArray<{ sourceSystem?: string | null }> | undefined,
): string | null {
  const src = (licenses?.[0]?.sourceSystem || "").trim().toLowerCase();
  if (!src) return null;
  if (src === "fl_dbpr") return "Florida DBPR";
  const slug = evidenceSlugFromLicenseSource(src);
  if (!slug || slug === "fl") return null;
  return boardShortLabel(slug);
}

function sourceLabel(kind: "Licensee" | "Doing business as", board: string | null): string {
  return board ? `${kind} (${board})` : kind;
}

export function presentProfileIdentity(contractor: {
  legalName?: string | null;
  dbaName?: string | null;
  licenses?: ReadonlyArray<{ sourceSystem?: string | null }>;
}): ProfileIdentityPresentation {
  const licenseeValue = recordedValue(contractor.legalName);
  const doingBusinessAsValue = recordedValue(contractor.dbaName);
  const board = sourceSpecificBoard(contractor.licenses);
  return {
    organizationLegalName: null,
    licenseeLabel: licenseeValue ? sourceLabel("Licensee", board) : null,
    licenseeValue,
    doingBusinessAsLabel: doingBusinessAsValue ? sourceLabel("Doing business as", board) : null,
    doingBusinessAsValue,
  };
}
