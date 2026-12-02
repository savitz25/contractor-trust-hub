/**
 * Board status words for Trust Report V2 R1.
 * DBPR letters use the checked dictionary only. Unknown letters stay codes.
 * Title, description, and body share this official word.
 * Present-tense wording, when a recorded expiration has passed, is presentLicenseStatus.
 * That helper must not replace the word returned here.
 */

import { sourceExtractLabel, type EvidenceStateSlug } from "@/lib/states/evidence-copy";

/** Official DBPR primary codes. https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/ */
const DBPR_PRIMARY: Record<string, string> = {
  C: "Current",
  P: "Probation",
  S: "Suspended",
};

/** Official DBPR secondary codes. */
const DBPR_SECONDARY: Record<string, string> = {
  A: "Active",
  I: "Inactive",
};

export const FL_DISCIPLINE_NOT_DISPLAYED =
  "Board disciplinary files are not displayed on this page.";

export const FL_WC_NOT_CHECKED =
  "Workers' compensation coverage was not checked. Florida's proof-of-coverage portal is the official place to look.";

export const FL_INSURANCE_NOT_CHECKED =
  "Insurance filings were not checked. A missing policy table is not a finding of no insurance.";

export const FL_BOND_NOT_CHECKED = "Bond filings were not checked.";

export const FL_COUNTY_NOT_CHECKED =
  "County licenses were not checked. A county name on this page is the address county on the state license, not a county competency card.";

export const FL_OSHA_NOT_DISPLAYED =
  "OSHA inspection records are not displayed on this page.";

export const FL_RECOVERY_FUND_NOT_DISPLAYED =
  "Recovery Fund records are not displayed on this page.";

export const FL_LICENSE_ONLY_SENTENCE =
  "This page is the license extract. It does not include a reviewed complaint history or a coverage filing. Those sources were not attached to this license number.";

/** No confirmed Sunbiz match. Distinct from a source that was not checked. */
export const FL_SUNBIZ_NO_CONFIRMED_MATCH =
  "No confirmed matching Sunbiz record. A high-confidence name and location match was not made. That is not proof the firm has no company filing. Entity links are not invented.";

export const WA_BOND_INSURANCE_OMISSION =
  "The L&I general license file used for this page does not include bond or insurance filings. Confirm both on the official L&I verify site.";

export const STATUS_UNVERIFIED = "status unverified in our dictionary";

export type LicenseStatusInput = {
  sourceSystem?: string | null;
  primaryStatus?: string | null;
  secondaryStatus?: string | null;
  statusNormalized?: string | null;
};

export type LicenseStatusPresentation = {
  /** Same string for the title, description, and visible status line. */
  word: string;
  unverified: boolean;
  /** Body-only label when the raw letter is not in the checked dictionary. */
  codeLabel: string | null;
};

function cleaned(value: string | null | undefined): string {
  return (value || "").trim();
}

function isDbprSource(sourceSystem: string | null | undefined): boolean {
  const src = cleaned(sourceSystem).toLowerCase();
  return src === "fl_dbpr" || src === "dbpr";
}

function looksLikeUncheckedCode(value: string): boolean {
  return /^[A-Za-z]{1,3}$/.test(value) && value === value.toUpperCase();
}

function titleCaseWord(status: string): string {
  return status
    .split(/\s+/)
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word))
    .join(" ");
}

function publishedWord(primary: string): string {
  const lower = primary.toLowerCase();
  if (lower === "active") return "Active";
  if (lower === "inactive") return "Inactive";
  if (lower === "current") return "Current";
  if (lower === "dissolved") return "Dissolved";
  if (lower === "expired") return "Expired";
  if (lower === "suspended") return "Suspended";
  if (lower === "revoked") return "Revoked";
  if (lower === "closed") return "Closed";
  if (lower === "deceased") return "Deceased";
  if (lower === "retired") return "Retired";
  if (lower.includes("out of business")) return "Out of business";
  if (lower.includes("voluntary surrender")) return "Voluntary surrender";
  if (lower.includes("pending")) return "Pending";
  return titleCaseWord(primary);
}

function fromNormalized(normalized: string | null | undefined): string | null {
  const value = cleaned(normalized);
  if (!value) return null;
  return publishedWord(value);
}

/**
 * One authoritative status phrase.
 * Florida DBPR `C` is Current. `C` with secondary `I` is Current, Inactive.
 * A published word such as Revoked is kept. It is not collapsed to Inactive.
 */
export function authoritativeLicenseStatus(input: LicenseStatusInput): LicenseStatusPresentation {
  const primary = cleaned(input.primaryStatus);
  const secondary = cleaned(input.secondaryStatus);
  const applyDbpr = isDbprSource(input.sourceSystem) || (!cleaned(input.sourceSystem) && looksLikeUncheckedCode(primary) && primary in DBPR_PRIMARY);

  if (applyDbpr && primary) {
    const primaryCode = primary.toUpperCase();
    const secondaryCode = secondary.toUpperCase();
    const primaryWord = DBPR_PRIMARY[primaryCode];
    let secondaryWord = DBPR_SECONDARY[secondaryCode];
    if (!secondaryWord && primaryWord === "Current") {
      const normalized = cleaned(input.statusNormalized).toLowerCase();
      if (normalized === "inactive") secondaryWord = "Inactive";
      if (normalized === "active") secondaryWord = "Active";
    }
    if (!primaryWord && looksLikeUncheckedCode(primary)) {
      return {
        word: STATUS_UNVERIFIED,
        unverified: true,
        codeLabel: `Board code: ${primaryCode}`,
      };
    }
    if (primaryWord) {
      if (secondaryWord === "Inactive") {
        return { word: `${primaryWord}, Inactive`, unverified: false, codeLabel: null };
      }
      return { word: primaryWord, unverified: false, codeLabel: null };
    }
    if (secondaryWord) {
      return { word: secondaryWord, unverified: false, codeLabel: null };
    }
  }

  if (primary && !looksLikeUncheckedCode(primary)) {
    return { word: publishedWord(primary), unverified: false, codeLabel: null };
  }

  if (primary && looksLikeUncheckedCode(primary) && isDbprSource(input.sourceSystem)) {
    return {
      word: STATUS_UNVERIFIED,
      unverified: true,
      codeLabel: `Board code: ${primary.toUpperCase()}`,
    };
  }

  const normalizedWord = fromNormalized(input.statusNormalized);
  if (normalizedWord && normalizedWord.toLowerCase() !== "other" && normalizedWord.toLowerCase() !== "unknown") {
    return { word: normalizedWord, unverified: false, codeLabel: null };
  }

  if (primary && looksLikeUncheckedCode(primary)) {
    return {
      word: STATUS_UNVERIFIED,
      unverified: true,
      codeLabel: `Board code: ${primary.toUpperCase()}`,
    };
  }

  return { word: normalizedWord || "Unknown", unverified: false, codeLabel: null };
}

export function isCurrentOrActiveStatusWord(word: string): boolean {
  const value = word.toLowerCase();
  return value === "current" || value === "active";
}

/** Source name that must not call a revoked or suspended record the current-active list. */
export function profileSourcePhrase(slug: EvidenceStateSlug, statusWord: string): string {
  if (slug === "az" && !isCurrentOrActiveStatusWord(statusWord)) {
    return "Arizona ROC license record";
  }
  if (slug === "wa") return "Washington L&I general license file";
  if (slug === "fl") return "Florida DBPR";
  return sourceExtractLabel(slug);
}
