/**
 * Server-rendered official source register.
 * Built from the profile already loaded. No extra query.
 * Missing sources are named as not checked or not displayed. They are not "none".
 */

import type { ContractorDetail, LicenseDetail } from "@/lib/contractors/types";
import { FL_BOND_NOT_CHECKED, FL_COUNTY_NOT_CHECKED, FL_DISCIPLINE_NOT_DISPLAYED, FL_INSURANCE_NOT_CHECKED, FL_LICENSE_ONLY_SENTENCE, FL_OSHA_NOT_DISPLAYED, FL_RECOVERY_FUND_NOT_DISPLAYED, FL_SUNBIZ_NO_CONFIRMED_MATCH, FL_WC_NOT_CHECKED, profileSourcePhrase, WA_BOND_INSURANCE_OMISSION } from "@/lib/contractors/license-status";
import { presentLicenseStatus, type PresentLicenseStatus } from "@/lib/contractors/license-status-presentation";
import { officialBoardVerifyUrl } from "@/lib/contractors/trust-report";
import {
  checkedItems,
  evidenceSlugForContractor,
  notCheckedItems,
} from "@/lib/states/evidence-copy";

export type SourceRegister = {
  shown: string[];
  notCheckedOrNotDisplayed: string[];
  /** Confirmed absence of a matching record. Not the same as a source that was not checked. */
  noConfirmedMatch: string[];
  licenseOnlySentence: string | null;
  /** True when the lists describe this profile, not a statewide checklist. */
  profileSpecific: boolean;
};

function licensePresentation(contractor: ContractorDetail, lic: LicenseDetail): PresentLicenseStatus {
  return presentLicenseStatus({
    sourceSystem: lic.sourceSystem,
    primaryStatus: lic.primaryStatus,
    secondaryStatus: lic.secondaryStatus,
    statusNormalized: lic.statusNormalized,
    expirationDate: lic.expirationDate,
    lastVerifiedAt: lic.lastVerifiedAt,
    verifyUrl: officialBoardVerifyUrl(contractor),
    slug: evidenceSlugForContractor(contractor),
  });
}

function shownLicenseLine(prefix: string, lic: LicenseDetail, status: PresentLicenseStatus): string[] {
  const verified = status.sourceDateLabel ? `, verified ${status.sourceDateLabel}` : "";
  const lines = [`${prefix} · ${lic.externalKey} · ${status.displayPhrase}${verified}`];
  if (status.codeLabel) lines.push(status.codeLabel);
  if (status.renewalNote) lines.push(status.renewalNote);
  if (status.invalidNote) lines.push(status.invalidNote);
  return lines;
}

export function shouldOmitFloridaDisciplineModule(
  slug: string | null | undefined,
  publicDisciplineCount: number,
): boolean {
  return slug === "fl" && publicDisciplineCount === 0;
}

export function buildSourceRegister(
  contractor: ContractorDetail,
  options?: { oshaDisplayed?: boolean },
): SourceRegister {
  const slug = evidenceSlugForContractor(contractor);
  const lic = contractor.licenses[0];
  const ent = contractor.entities[0];
  const oshaDisplayed = options?.oshaDisplayed === true;
  const publicDiscipline = contractor.discipline.length;
  const status = lic ? licensePresentation(contractor, lic) : null;

  if (slug === "fl") {
    const shown: string[] = [];
    if (lic && status) {
      shown.push(
        ...shownLicenseLine(
          "Florida DBPR construction license extract",
          lic,
          status,
        ),
      );
    }
    if (ent) {
      shown.push(
        `Florida Sunbiz · ${ent.legalName}${ent.status ? ` · ${ent.status}` : ""} · linked on this page`,
      );
    }
    if (publicDiscipline > 0) {
      shown.push(
        `Florida board discipline rows displayed on this page: ${publicDiscipline}. The text is the board's, not a Contractor Trust Hub finding.`,
      );
    }
    if (oshaDisplayed) {
      shown.push("OSHA cited-penalty aggregate displayed on this page. An inspection list is not displayed.");
    }

    const notCheckedOrNotDisplayed = [
      FL_WC_NOT_CHECKED,
      FL_INSURANCE_NOT_CHECKED,
      FL_BOND_NOT_CHECKED,
      FL_COUNTY_NOT_CHECKED,
    ];
    if (publicDiscipline === 0) notCheckedOrNotDisplayed.push(FL_DISCIPLINE_NOT_DISPLAYED);
    if (!oshaDisplayed) notCheckedOrNotDisplayed.push(FL_OSHA_NOT_DISPLAYED);
    notCheckedOrNotDisplayed.push(FL_RECOVERY_FUND_NOT_DISPLAYED);

    return {
      shown,
      notCheckedOrNotDisplayed,
      noConfirmedMatch: ent ? [] : [FL_SUNBIZ_NO_CONFIRMED_MATCH],
      licenseOnlySentence: contractor.isThinProfile ? FL_LICENSE_ONLY_SENTENCE : null,
      profileSpecific: true,
    };
  }

  if (slug === "wa") {
    const shown: string[] = [];
    if (lic && status) {
      shown.push(...shownLicenseLine(profileSourcePhrase("wa", status.word), lic, status));
    }
    return {
      shown,
      notCheckedOrNotDisplayed: [
        WA_BOND_INSURANCE_OMISSION,
        "Workers' compensation coverage was not checked.",
        "Complaints are not in this general license file and are not displayed on this page.",
      ],
      noConfirmedMatch: [],
      licenseOnlySentence: null,
      profileSpecific: true,
    };
  }

  if (slug === "az") {
    const shown: string[] = [];
    if (lic && status) {
      shown.push(...shownLicenseLine(profileSourcePhrase("az", status.word), lic, status));
    }
    if (publicDiscipline > 0) {
      shown.push("Arizona ROC disciplinary rows displayed on this page.");
    }
    const notCheckedOrNotDisplayed = [
      "Insurance filings were not checked.",
      "Bond filings were not checked.",
    ];
    if (publicDiscipline === 0) {
      notCheckedOrNotDisplayed.push(
        "ROC disciplinary actions are not displayed as a clear record. Absence on this page is not a certificate of clean history.",
      );
    }
    return { shown, notCheckedOrNotDisplayed, noConfirmedMatch: [], licenseOnlySentence: null, profileSpecific: true };
  }

  return {
    shown: checkedItems(slug),
    notCheckedOrNotDisplayed: notCheckedItems(slug),
    noConfirmedMatch: [],
    licenseOnlySentence: null,
    profileSpecific: false,
  };
}
