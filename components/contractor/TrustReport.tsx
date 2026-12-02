import Link from "next/link";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  formatDate,
  formatDateTime,
  matchMethodLabel,
  statusLabel,
} from "@/lib/contractors/format";
import { FL_SUNBIZ_NO_CONFIRMED_MATCH, WA_BOND_INSURANCE_OMISSION } from "@/lib/contractors/license-status";
import { presentLicenseStatus } from "@/lib/contractors/license-status-presentation";
import { shouldOmitFloridaDisciplineModule } from "@/lib/contractors/source-register";
import { getOccupationInfo } from "@/lib/contractors/occupations";
import {
  buildConsumerMeaning,
  buildEvidencePillars,
  buildHiringGuidance,
  findDiscrepancies,
  freshestVerifiedAt,
  matchConfidenceLine,
  type EvidenceTone,
} from "@/lib/contractors/trust-report";
import type { ContractorDetail } from "@/lib/contractors/types";
import type { EvidenceState } from "@/lib/states/config";
import {
  disciplineSectionBlurb,
  disciplineSectionTitle,
  evidenceSlugForContractor,
  evidenceSlugFromHomeState,
  type EvidenceStateSlug,
} from "@/lib/states/evidence-copy";
import {
  getNjCredentialInfo,
  njCredentialPlainLabel,
} from "@/lib/states/nj-credentials";
import {
  getTxTradeInfo,
  txTradeOfficialSuffix,
  txTradePlainLabel,
} from "@/lib/states/tx-trades";
import { getOrCcbTypeInfo, orCcbDisplayLabel, OR_CCB_SEARCH_URL } from "@/lib/states/or-ccb";
import { getWaLniTypeInfo, waLniDisplayLabel, WA_LNI_VERIFY_URL } from "@/lib/states/wa-lni";
import {
  azRocCategoryFromSecondary,
  azRocDisplayLabel,
  getAzRocClassInfo,
  AZ_ROC_SEARCH_URL,
} from "@/lib/states/az-roc";
import { getLaLslbcTypeInfo, laLslbcDisplayLabel, LA_LSLBC_SEARCH_URL } from "@/lib/states/la-lslbc";
import {
  getMsSbcTypeInfo,
  msSbcDisplayLabel,
  msSbcPublishedNumber,
  msSbcSuffixCode,
  MS_SBC_SEARCH_URL,
} from "@/lib/states/ms-sbc";

const toneRing: Record<EvidenceTone, string> = {
  good: "border-emerald-200 bg-emerald-50/80",
  warn: "border-amber-200 bg-amber-50/90",
  bad: "border-rose-200 bg-rose-50/90",
  neutral: "border-[var(--border)] bg-[var(--panel)]",
};

const toneDot: Record<EvidenceTone, string> = {
  good: "bg-emerald-600",
  warn: "bg-amber-500",
  bad: "bg-rose-600",
  neutral: "bg-slate-400",
};

const toneText: Record<EvidenceTone, string> = {
  good: "text-emerald-900",
  warn: "text-amber-950",
  bad: "text-rose-900",
  neutral: "text-[var(--muted)]",
};

export function EvidenceSummary({ contractor }: { contractor: ContractorDetail }) {
  const pillars = buildEvidencePillars(contractor);
  // First screen: license, entity/secondary, discipline/coverage, insurance (skip pure freshness card in grid — shown in header)
  const mainPillars = pillars.filter((p) => p.id !== "freshness");
  const entity = contractor.entities[0];
  const conf = matchConfidenceLine(entity);
  const slug = evidenceSlugForContractor(contractor);
  const freshest = freshestVerifiedAt(contractor);
  const intro =
    slug === "tx"
      ? "At-a-glance checks from the TDLR / TSBPE extract — not a score or ranking."
      : slug === "or"
        ? "At-a-glance checks from the Oregon CCB Active Licenses extract — not a score or ranking."
        : slug === "wa"
          ? "At-a-glance checks from the Washington L&I contractor extract — not a score or ranking."
          : slug === "az"
            ? "At-a-glance checks from the Arizona ROC posting list — not a score or ranking."
            : slug === "la"
              ? "At-a-glance checks from the Louisiana LSLBC public roster — not a score or ranking."
              : slug === "ms"
                ? "At-a-glance checks from the Mississippi MSBOC public list — not a score or ranking."
                : slug === "ky"
                  ? "At-a-glance checks from the Kentucky DHBC specialty extract — not a score or ranking."
                  : slug === "ca"
                    ? "At-a-glance checks from the CSLB public list extract — not a score or ranking."
                    : slug === "nj"
                      ? "At-a-glance checks from New Jersey DCA extracts — not a score or ranking."
                      : "At-a-glance checks from official extracts — not a score or ranking.";

  return (
    <section
      id="evidence-summary"
      className="scroll-mt-24 sm:scroll-mt-28"
      aria-labelledby="evidence-summary-heading"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-3">
        <div>
          <h2
            id="evidence-summary-heading"
            className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]"
          >
            What we know from the extract
          </h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{intro}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {conf && (slug === "fl" || slug === "nj") ? (
            <p className="w-fit max-w-full rounded-full border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium leading-snug text-[var(--accent)]">
              {conf}
            </p>
          ) : null}
          {freshest ? (
            <p className="w-fit rounded-full border border-[var(--border)] bg-white px-3 py-1 text-xs text-[var(--muted)]">
              Data updated {formatDateTime(freshest)}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-3 grid gap-2 sm:mt-4 sm:grid-cols-2 lg:grid-cols-4 sm:gap-3">
        {mainPillars.map((p) => (
          <div
            key={p.id}
            className={`rounded-2xl border px-3.5 py-3 sm:px-4 sm:py-4 ${toneRing[p.tone]}`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${toneDot[p.tone]}`}
                aria-hidden
              />
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                {p.label}
              </p>
            </div>
            <p className={`mt-1.5 text-[15px] font-semibold leading-snug sm:text-base ${toneText[p.tone]}`}>
              {p.statusLine}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{p.detail}</p>
            {p.lastVerifiedAt ? (
              <p className="mt-2 text-[11px] text-[var(--muted)]">
                In our data {formatDateTime(p.lastVerifiedAt)}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/** First-screen plain-language bullets (3–5). */
export function ConsumerMeaning({ contractor }: { contractor: ContractorDetail }) {
  const points = buildConsumerMeaning(contractor);
  return (
    <section
      id="what-this-means"
      className="scroll-mt-24 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 sm:scroll-mt-28 sm:p-5"
      aria-labelledby="what-this-means-heading"
    >
      <h2
        id="what-this-means-heading"
        className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]"
      >
        What this means for you
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)] sm:text-sm">
        Plain-language notes from evidence already on this report. Educational only — not advice to
        hire or avoid anyone.
      </p>
      <ul className="mt-3.5 space-y-3 sm:mt-4 sm:space-y-3.5">
        {points.map((p) => (
          <li key={p.id} className="flex gap-3 text-sm leading-relaxed">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${toneDot[p.tone]}`}
              aria-hidden
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                {p.label}
              </p>
              <p className="mt-0.5 text-[var(--text)]">{p.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HiringGuidance({ contractor }: { contractor: ContractorDetail }) {
  const points = buildHiringGuidance(contractor);
  const isFl = (contractor.homeState || "").toUpperCase() === "FL";
  return (
    <section
      id="hiring"
      className="scroll-mt-24 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 sm:scroll-mt-28 sm:p-6 print:break-inside-avoid"
      aria-labelledby="hiring-guidance-heading"
    >
      <h2
        id="hiring-guidance-heading"
        className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]"
      >
        Hiring notes (detail)
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
        Same evidence as above, kept here for researchers who scroll the full dossier.
      </p>
      <ul className="mt-4 space-y-3.5 sm:mt-5 sm:space-y-4">
        {points.map((p) => (
          <li key={p.id} className="flex gap-3 text-sm leading-relaxed">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${toneDot[p.tone]}`}
              aria-hidden
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                {p.label}
              </p>
              <p className="mt-0.5 text-[var(--text)]">{p.text}</p>
            </div>
          </li>
        ))}
      </ul>
      {isFl ? (
        <div className="mt-5 border-t border-[var(--border)] pt-4 print:hidden">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            Decision tools
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <a
              href={`/tools/quote-analyzer?name=${encodeURIComponent(contractor.displayName)}&contractor=${encodeURIComponent(contractor.slug)}`}
              className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--navy)] no-underline"
            >
              Analyze a quote from this contractor
            </a>
            <a
              href="/tools/pre-hire-checklist"
              className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--navy)] no-underline"
            >
              Pre-hire checklist
            </a>
            <a
              href="/tools/scope-builder"
              className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--navy)] no-underline"
            >
              Build project scope
            </a>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function DiscrepanciesSection({ contractor }: { contractor: ContractorDetail }) {
  const items = findDiscrepancies(contractor);
  if (items.length === 0) return null;
  const slug = evidenceSlugForContractor(contractor);
  const title =
    slug === "fl"
      ? "Notes comparing license and Sunbiz"
      : "Notes comparing license and entity filing";

  return (
    <section
      className="rounded-2xl border border-[var(--border)] bg-[var(--panel)]/60 p-4 sm:p-6"
      aria-labelledby="discrepancies-heading"
    >
      <h2
        id="discrepancies-heading"
        className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]"
      >
        {title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
        These differences are common in public records and are not automatic red flags. We show
        them so you can double-check details before you hire.
      </p>
      <ul className="mt-4 space-y-3">
        {items.map((d) => (
          <li
            key={d.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/80 px-4 py-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-[var(--text)]">{d.title}</p>
              <span
                className={
                  d.severity === "attention"
                    ? "rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-900 ring-1 ring-inset ring-amber-200"
                    : "rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-600 ring-1 ring-inset ring-slate-200"
                }
              >
                {d.severity === "attention" ? "Worth confirming" : "FYI"}
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">{d.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LicensesSection({
  licenses,
  verifyUrl = null,
  stateSlug = null,
}: {
  licenses: ContractorDetail["licenses"];
  verifyUrl?: string | null;
  stateSlug?: EvidenceStateSlug | null;
}) {
  if (licenses.length === 0) {
    return (
      <section
        id="licenses"
        className="scroll-mt-28 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-5"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">
          License evidence
        </h2>
        <p className="mt-3 text-sm text-[var(--muted)]">
          No licenses on file for this profile in current extracts.
        </p>
      </section>
    );
  }

  return (
    <section
      id="licenses"
      className="scroll-mt-28 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-5 sm:p-6"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">
        License evidence
      </h2>
      <div className="mt-4 space-y-4">
        {licenses.map((lic) => {
          const src = (lic.sourceSystem || "").toLowerCase();
          const isTsbpe = src === "tx_tsbpe";
          const isWa = src === "wa_lni";
          const isAz = src === "az_roc";
          const isLa = src === "la_lslbc";
          const isMs = src === "ms_sbc";
          const isOr = src === "or_ccb" || (lic.state === "OR" && !isWa && !isAz && !isLa && !isMs);
          const isTx =
            src === "tx_tdlr" ||
            isTsbpe ||
            (lic.state === "TX" && !isWa && !isAz && !isLa && !isMs && src !== "or_ccb");
          const isNj =
            src === "nj_dca" || (lic.state === "NJ" && !isWa && !isAz && !isLa && !isMs && src !== "or_ccb");
          const occ = getOccupationInfo(lic.occupationCode);
          const txTrade = isTx ? getTxTradeInfo(lic.occupationCode) : null;
          const njCred = isNj ? getNjCredentialInfo(lic.occupationCode) : null;
          const orType = isOr ? getOrCcbTypeInfo(lic.occupationCode) : null;
          const waType = isWa ? getWaLniTypeInfo(lic.occupationCode) : null;
          const azCat = isAz ? azRocCategoryFromSecondary(lic.secondaryStatus) : null;
          const azClass = isAz ? getAzRocClassInfo(lic.occupationCode) : null;
          const laType = isLa ? getLaLslbcTypeInfo(lic.occupationCode) : null;
          const msType = isMs ? getMsSbcTypeInfo(lic.occupationCode) : null;
          const label = isTx
            ? txTradePlainLabel(lic.occupationCode)
            : isNj
              ? njCredentialPlainLabel(lic.occupationCode)
              : isOr
                ? orCcbDisplayLabel(lic.occupationCode)
                : isWa
                  ? waLniDisplayLabel(lic.occupationCode)
                  : isAz
                    ? azRocDisplayLabel(lic.occupationCode)
                    : isLa
                      ? laLslbcDisplayLabel(lic.occupationCode)
                      : isMs
                        ? msSbcDisplayLabel(lic.occupationCode)
              : occ.label;
          const licenseStatus = presentLicenseStatus({
            sourceSystem: lic.sourceSystem,
            primaryStatus: lic.primaryStatus,
            secondaryStatus: lic.secondaryStatus,
            statusNormalized: lic.statusNormalized,
            expirationDate: lic.expirationDate,
            lastVerifiedAt: lic.lastVerifiedAt,
            verifyUrl,
            slug: stateSlug,
          });
          const officialSuffix = isTx ? txTradeOfficialSuffix(lic.occupationCode) : null;
          return (
            <article
              key={lic.id}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="break-all font-mono text-sm font-semibold tracking-wide text-[var(--accent)] sm:text-base">
                  {lic.externalKey}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {lic.sourceSystem ? (
                    <span className="rounded-full border border-[var(--border)] bg-white px-2 py-0.5 font-mono text-[10px] text-[var(--muted)]">
                      {lic.sourceSystem}
                    </span>
                  ) : null}
                  <StatusBadge
                    status={licenseStatus.badgeStatus}
                    label={`${isNj ? "Registration" : "License"}: ${licenseStatus.displayPhrase}`}
                  />
                </div>
              </div>
              <p className="mt-2 text-sm font-semibold leading-snug text-[var(--text)] sm:text-[15px]">
                {label}
              </p>
              {licenseStatus.codeLabel ? (
                <p className="mt-1 text-xs text-[var(--muted)]">{licenseStatus.codeLabel}</p>
              ) : null}
              {licenseStatus.renewalNote ? (
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{licenseStatus.renewalNote}</p>
              ) : null}
              {licenseStatus.invalidNote ? (
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{licenseStatus.invalidNote}</p>
              ) : null}
              {isTx ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-[var(--navy)]/15 bg-[var(--navy)]/[0.04] px-2 py-0.5 text-[11px] font-medium text-[var(--navy)]">
                    {txTrade?.chip ?? "Specialty"} · {isTsbpe ? "TSBPE" : "TDLR"}
                  </span>
                  {officialSuffix ? (
                    <span className="text-xs text-[var(--muted)]">
                      Official: {officialSuffix}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {isNj && njCred ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-950">
                    {njCred.chip} · NJ extract
                  </span>
                </div>
              ) : null}
              {isOr && orType ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-950">
                    {orType.chip} · CCB
                  </span>
                </div>
              ) : null}
              {isWa && waType ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-medium text-cyan-950">
                    {waType.chip} · L&I
                  </span>
                </div>
              ) : null}
              {isAz && (azCat || azClass) ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-950">
                    {azCat?.chip || azClass?.chip} · ROC
                  </span>
                </div>
              ) : null}
              {isLa && laType ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-950">
                    {laType.chip} · {laType.official}
                  </span>
                </div>
              ) : null}
              {isMs && msType ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-950">
                    {msType.family === "residential" ? "Residential" : "Commercial"}
                    {msSbcSuffixCode(lic.licenseNumber) ? ` · ${msSbcSuffixCode(lic.licenseNumber)}` : ""}
                  </span>
                  {msSbcPublishedNumber(lic.licenseNumber || lic.externalKey) ? (
                    <span className="font-mono text-[11px] text-[var(--muted)]">
                      {msSbcPublishedNumber(lic.licenseNumber || lic.externalKey)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--muted)]">No license number published</span>
                  )}
                </div>
              ) : null}
              {isNj && njCred ? (
                <div className="mt-3 rounded-lg border border-violet-200/80 bg-violet-50/50 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-violet-900/80">
                    What this credential allows / does not imply
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">{njCred.allows}</p>
                  <p className="mt-2 border-t border-violet-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Does not imply: </span>
                    {njCred.doesNotImply}
                  </p>
                </div>
              ) : isOr ? (
                <div className="mt-3 rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-900/70">
                    Oregon CCB — statewide contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {orType?.scopeNote ??
                      "Published CCB Active Licenses row. Confirm current status on the official CCB search."}
                  </p>
                  {lic.secondaryStatus ? (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
                      {lic.secondaryStatus}
                    </p>
                  ) : null}
                  <p className="mt-2 border-t border-emerald-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    Bond and insurance amounts are as published in the extract — not a live
                    certificate check.{" "}
                    <a
                      href={OR_CCB_SEARCH_URL}
                      className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Official CCB search
                    </a>
                    .
                  </p>
                </div>
              ) : isWa ? (
                <div className="mt-3 rounded-lg border border-cyan-200/80 bg-cyan-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-cyan-900/70">
                    Washington L&I — statewide contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {waType?.scopeNote ??
                      "Published L&I contractor license row. Confirm current status on the official L&I verify site."}
                  </p>
                  {lic.secondaryStatus ? (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
                      {lic.secondaryStatus}
                    </p>
                  ) : null}
                  <p className="mt-2 border-t border-cyan-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    This general extract does not publish bond or insurance.{" "}
                    <a
                      href={WA_LNI_VERIFY_URL}
                      className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Official L&I verify
                    </a>
                    .
                  </p>
                </div>
              ) : isAz ? (
                <div className="mt-3 rounded-lg border border-amber-200/80 bg-amber-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-900/70">
                    Arizona ROC — statewide contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {azCat?.scopeNote ||
                      azClass?.scopeNote ||
                      "Published ROC current posting-list row. Confirm current status on the official ROC search."}
                  </p>
                  {lic.secondaryStatus ? (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
                      {lic.secondaryStatus}
                    </p>
                  ) : null}
                  <p className="mt-2 border-t border-amber-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    This posting list does not publish bond, insurance, or full discipline.{" "}
                    <a
                      href={AZ_ROC_SEARCH_URL}
                      className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Official ROC search
                    </a>
                    .
                  </p>
                </div>
              ) : isLa ? (
                <div className="mt-3 rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-indigo-900/70">
                    Louisiana LSLBC — statewide contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {laType?.scopeNote ??
                      "Published LSLBC public roster row. Confirm current status on the official LSLBC lookup."}
                  </p>
                  {lic.secondaryStatus ? (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
                      {lic.secondaryStatus}
                    </p>
                  ) : null}
                  <p className="mt-2 border-t border-indigo-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    This official roster is Active only and does not publish trade classifications,
                    qualifying parties, bond, or insurance.{" "}
                    <a
                      href={LA_LSLBC_SEARCH_URL}
                      className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Official LSLBC lookup
                    </a>
                    .
                  </p>
                </div>
              ) : isMs ? (
                <div className="mt-3 rounded-lg border border-sky-200/80 bg-sky-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-900/70">
                    Mississippi MSBOC — statewide contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {msType?.scopeNote ??
                      "Published MSBOC public list row. Confirm current status on the official board lookup."}
                  </p>
                  {lic.secondaryStatus ? (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
                      {lic.secondaryStatus}
                    </p>
                  ) : null}
                  <p className="mt-2 border-t border-sky-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    This official exported list does not publish bond, insurance, or discipline.
                    A miss here is not proof someone is unlicensed.{" "}
                    <a
                      href={MS_SBC_SEARCH_URL}
                      className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Official MSBOC lookup
                    </a>
                    .
                  </p>
                </div>
              ) : !isTx ? (
                <div className="mt-3 rounded-lg border border-[var(--border)]/80 bg-[var(--bg)]/50 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    What this class typically covers
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">{occ.allows}</p>
                  <p className="mt-2 border-t border-[var(--border)]/60 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    {occ.notes}
                  </p>
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-sky-200/80 bg-sky-50/60 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-900/70">
                    Specialty trade — not a general contractor license
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">
                    {txTrade?.scopeNote ??
                      (isTsbpe
                        ? "This is a TSBPE plumbing credential. Texas does not issue a statewide general contractor license."
                        : "This is a TDLR specialty trade license. Texas does not issue a statewide general contractor credential for this search.")}
                  </p>
                  <p className="mt-2 border-t border-sky-200/70 pt-2 text-sm leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]/90">Good to know: </span>
                    Confirm current status on the official {isTsbpe ? "TSBPE" : "TDLR"} license
                    search before hiring. Most local builder registrations are outside this extract.
                  </p>
                </div>
              )}
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[var(--muted)]">Original licensure</dt>
                  <dd className="text-[var(--text)]">{formatDate(lic.originalLicensureDate)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Effective</dt>
                  <dd className="text-[var(--text)]">{formatDate(lic.effectiveDate)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Expiration</dt>
                  <dd className="text-[var(--text)]">{formatDate(lic.expirationDate)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Board / source</dt>
                  <dd className="text-[var(--text)]">
                    {lic.boardNumber ||
                      (isNj
                        ? "NJ DCA"
                        : isOr
                          ? "CCB"
                          : isWa
                            ? "L&I"
                            : isAz
                              ? "ROC"
                              : isLa
                                ? "LSLBC"
                                : isMs
                                  ? "MSBOC"
                                  : isTsbpe
                                    ? "TSBPE"
                                    : isTx
                                      ? "TDLR"
                                      : src === "ky_dhbc"
                                        ? "DHBC"
                                        : src === "ca_cslb"
                                          ? "CSLB"
                                          : "CILB / DBPR")}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[var(--muted)]">Address / county on file</dt>
                  <dd className="text-[var(--text)]">
                    {[lic.addressLine1, lic.city, lic.state, lic.postalCode, lic.countyName]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-[var(--muted)]">Source / last verified</dt>
                  <dd className="break-words text-[var(--text)]">
                    {isNj
                      ? "New Jersey registration extract"
                      : isOr
                        ? "Oregon CCB"
                        : isWa
                          ? "Washington L&I"
                          : isAz
                            ? "Arizona ROC"
                            : isLa
                              ? "Louisiana LSLBC"
                              : isMs
                                ? "Mississippi MSBOC"
                                : isTsbpe
                                  ? "Texas TSBPE"
                                  : isTx
                                    ? "Texas TDLR"
                                    : src === "ky_dhbc"
                                      ? "Kentucky DHBC"
                                      : src === "ca_cslb"
                                        ? "California CSLB"
                                        : "Florida DBPR"}{" "}
                    ({lic.sourceSystem}) · {formatDateTime(lic.lastVerifiedAt)}
                  </dd>
                </div>
              </dl>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function EntitySection({
  entities,
  state,
}: {
  entities: ContractorDetail["entities"];
  state: EvidenceState;
}) {
  if (entities.length === 0) {
    return (
      <section
        id="entity"
        className="scroll-mt-28 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-5 sm:p-6"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">
          Business / entity signals ({state.entityRegistryLabel.split("(")[0].trim()})
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
          {state.slug === "fl"
            ? FL_SUNBIZ_NO_CONFIRMED_MATCH
            : "No high-confidence entity link for this contractor yet. We only link exact name/geo matches — we do not invent entity links."}
        </p>
      </section>
    );
  }

  return (
    <section
      id="entity"
      className="scroll-mt-28 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-5 sm:p-6"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">
        Business / entity signals
      </h2>
      <div className="mt-4 space-y-4">
        {entities.map((ent) => (
          <article
            key={ent.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-[var(--text)]">{ent.legalName}</p>
                <p className="mt-1 font-mono text-sm text-[var(--accent)]">
                  Doc {ent.externalKey}
                </p>
              </div>
              <StatusBadge
                status={ent.status}
                label={`Entity: ${statusLabel(ent.status)}`}
              />
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
              {matchConfidenceLine(ent) || matchMethodLabel(ent.matchMethod)}
            </p>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-[var(--muted)]">Entity type</dt>
                <dd className="text-[var(--text)]">{ent.entityType || "—"}</dd>
              </div>
              <div>
                <dt className="text-[var(--muted)]">Formation date</dt>
                <dd className="text-[var(--text)]">{formatDate(ent.formationDate)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[var(--muted)]">Principal address</dt>
                <dd className="text-[var(--text)]">
                  {[ent.principalAddress, ent.city, ent.state, ent.postalCode]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[var(--muted)]">Registered agent</dt>
                <dd className="text-[var(--text)]">{ent.registeredAgentName || "—"}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[var(--muted)]">Match quality</dt>
                <dd className="text-[var(--text)]">
                  {matchMethodLabel(ent.matchMethod)}
                  {ent.matchConfidence != null
                    ? ` · confidence ${ent.matchConfidence.toFixed(2)}`
                    : ""}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[var(--muted)]">Source / last verified</dt>
                <dd className="text-[var(--text)]">
                  {state.entityRegistryLabel} ({ent.sourceSystem}) ·{" "}
                  {formatDateTime(ent.lastVerifiedAt)}
                </dd>
              </div>
            </dl>
            {ent.officers.length > 0 && (
              <div className="mt-4 border-t border-[var(--border)] pt-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Officers / managers (as published)
                </p>
                <ul className="mt-2 space-y-2 text-sm">
                  {ent.officers.slice(0, 8).map((o, i) => (
                    <li key={`${o.name}-${i}`} className="text-[var(--text)]">
                      <span className="text-[var(--muted)]">{o.title || "—"}</span>
                      {" · "}
                      {o.name || "—"}
                      {o.city ? ` · ${o.city}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function DisciplineSection({
  discipline,
  homeState,
  evidenceSlug,
}: {
  discipline: ContractorDetail["discipline"];
  homeState?: string | null;
  /** License source state. Falls back to the mailing home state. */
  evidenceSlug?: EvidenceStateSlug;
}) {
  const hasActions = discipline.length > 0;
  const slug = evidenceSlug ?? evidenceSlugFromHomeState(homeState);
  if (shouldOmitFloridaDisciplineModule(slug, discipline.length)) return null;
  const title = disciplineSectionTitle(slug);
  const blurb = disciplineSectionBlurb(slug);
  const recordWord = slug === "nj" ? "Enforcement" : "Discipline";

  return (
    <section
      id="caution"
      className="scroll-mt-28 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-4 sm:p-6"
      aria-labelledby="discipline-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="discipline-heading"
            className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]"
          >
            {title}
          </h2>
          <p className="mt-1 text-xs text-[var(--muted)]">{blurb}</p>
        </div>
        <span
          className={
            hasActions
              ? "rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-200"
              : "rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200"
          }
        >
          {hasActions
            ? `${recordWord} records identified (${discipline.length})`
            : slug === "az"
              ? "No linked rows in the ROC discipline window"
              : `No ${recordWord.toLowerCase()} records identified in current extracts`}
        </span>
      </div>

      {!hasActions ? (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-4">
          <p className="text-sm font-medium text-emerald-900">
            No {recordWord.toLowerCase()} records identified in current extracts
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
            {slug === "nj" ? (
              <>
                Our New Jersey Standard Files extract does not currently attach a public discipline
                flag to this profile. That is{" "}
                <strong className="font-medium text-[var(--text)]">not</strong> a certificate of
                clean history: the bulk file is a flag only (no full case history), and records may
                exist outside these extracts or after our last load. Re-check official DCA /
                MyLicense tools before hiring.
              </>
            ) : slug === "az" ? (
              <>
                Our Arizona ROC disciplinary actions posting list does not currently attach a row to
                this profile. That is{" "}
                <strong className="font-medium text-[var(--text)]">not</strong> a certificate of clean
                history: the official CSV is a published snapshot (typically Suspended/Revoked with a
                case number), may omit actions outside that file or after our last load, and current
                standing can change. Re-check the official ROC contractor search before hiring.
              </>
            ) : slug === "fl" ? (
              <>
                Our Florida board discipline files do not currently attach an action to this profile.
                That is <strong className="font-medium text-[var(--text)]">not</strong> a certificate
                of clean history: records may exist outside these extracts, under another name, or
                after our last load. Re-check the official DBPR board before hiring.
              </>
            ) : (
              <>
                Our current extracts do not attach a discipline action to this profile. That is{" "}
                <strong className="font-medium text-[var(--text)]">not</strong> a certificate of clean
                history: records may exist outside these extracts or after our last load. Re-check the
                official board before hiring.
              </>
            )}
          </p>
          <p className="mt-2 text-xs text-[var(--muted)]">
            What this means: absence in our extract ≠ cleared. Worth confirming on the official
            source the day you hire.
          </p>
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm leading-relaxed text-[var(--muted)]">
            {slug === "nj" ? (
              <>
                The following rows are public discipline flags from the DCA Standard Files bulk
                extract. They do not include case narrative or disposition dates in this feed. We
                describe records factually — we do not score severity or recommend hire/avoid.
              </>
            ) : slug === "az" ? (
              <>
                The following rows come from the official ROC disciplinary actions posting list.
                Published fields are typically case number, license class, and a short status word
                (e.g. Suspended, Revoked) — not full case narrative. Some forms of discipline are
                temporary. Confirm current standing on the official ROC contractor search. We describe
                records factually — we do not score severity or recommend hire/avoid.
              </>
            ) : (
              <>
                The following records appear in board extracts. Each row includes date and source
                fields when present. We describe records factually — we do not score severity or
                recommend hire/avoid.
              </>
            )}
          </p>
          <ul className="mt-4 space-y-3">
            {discipline.map((d) => {
              const when = formatDate(d.dispositionDate || d.enteredDate);
              const headline =
                d.disposition || d.classification || d.violationCode || "Board action";
              return (
                <li
                  key={d.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold text-[var(--text)]">{headline}</p>
                    <p className="shrink-0 text-xs tabular-nums text-[var(--muted)]">{when}</p>
                  </div>
                  <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                    {d.classification && d.classification !== headline && (
                      <div>
                        <dt className="text-[var(--muted)]">Classification</dt>
                        <dd className="text-[var(--text)]">{d.classification}</dd>
                      </div>
                    )}
                    {d.licenseType && (
                      <div>
                        <dt className="text-[var(--muted)]">License type (as filed)</dt>
                        <dd className="text-[var(--text)]">{d.licenseType}</dd>
                      </div>
                    )}
                    {d.complaintNumber && (
                      <div>
                        <dt className="text-[var(--muted)]">Complaint / case</dt>
                        <dd className="font-mono text-[var(--accent)]">{d.complaintNumber}</dd>
                      </div>
                    )}
                    {d.violationCode && (
                      <div>
                        <dt className="text-[var(--muted)]">Violation code</dt>
                        <dd className="text-[var(--text)]">{d.violationCode}</dd>
                      </div>
                    )}
                  </dl>
                  {d.disciplineDescription && (
                    <p className="mt-3 leading-relaxed text-[var(--muted)]">
                      {d.disciplineDescription}
                    </p>
                  )}
                  <p className="mt-3 border-t border-[var(--border)]/80 pt-2 text-xs text-[var(--muted)]">
                    Source:{" "}
                    {d.sourceDataset === "roc_disciplinary_actions"
                      ? "Arizona ROC disciplinary actions posting list"
                      : d.sourceDataset ||
                        (slug === "az"
                          ? "Arizona ROC disciplinary extract"
                          : slug === "nj"
                            ? "NJ DCA Standard Files extract"
                            : "Florida board discipline extract")}
                    {d.lastVerifiedAt
                      ? ` · in our data ${formatDateTime(d.lastVerifiedAt)}`
                      : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

export function SourcesFooter({
  contractor,
  state,
}: {
  contractor: ContractorDetail;
  state: EvidenceState;
}) {
  const lic = contractor.licenses[0];
  const ent = contractor.entities[0];
  const hs = (contractor.homeState || "").toUpperCase();
  const isTx = state.slug === "tx" || hs === "TX";
  const isNj = state.slug === "nj" || hs === "NJ";
  const isOr = state.slug === "or" || hs === "OR";
  const isWa = state.slug === "wa" || hs === "WA";
  const isAz = state.slug === "az" || hs === "AZ";
  const isLa = state.slug === "la" || hs === "LA";
  const isMs = state.slug === "ms" || hs === "MS";
  const isKy = state.slug === "ky" || hs === "KY";
  const isCa = state.slug === "ca" || hs === "CA";
  const isFl = !isTx && !isNj && !isOr && !isWa && !isAz && !isLa && !isMs && !isKy && !isCa;

  return (
    <aside className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-elevated)]/50 px-4 py-5 text-sm leading-relaxed text-[var(--muted)] sm:px-5">
      <h2 className="text-sm font-semibold text-[var(--text)]">Sources &amp; last verified</h2>
      <p className="mt-2 text-xs text-[var(--muted)]">
        “Last verified” means present in our successful ingest of the public extract — not a live
        check at page load. Official boards remain authoritative.
      </p>
      <ul className="mt-4 space-y-3">
        <li>
          <span className="font-medium text-[var(--text)]">
            {isNj
              ? "Registration / credential (NJ extract)"
              : isOr
                ? "License (Oregon CCB)"
                : isWa
                  ? "License (Washington L&I)"
                  : isAz
                    ? "License (Arizona ROC)"
                    : isLa
                      ? "License (Louisiana LSLBC)"
                      : isMs
                        ? "License (Mississippi MSBOC)"
                        : isKy
                          ? "License (Kentucky DHBC)"
                          : isCa
                            ? "License (California CSLB)"
              : isTx
                ? "License (TDLR)"
                : "License (DBPR)"}
          </span>
          <br />
          <a href={state.boardUrl} target="_blank" rel="noreferrer">
            {state.boardLabel}
          </a>
          <br />
          <span className="text-xs">
            Source system:{" "}
            {lic?.sourceSystem ||
              state.licenseSource ||
              (isNj
                ? "nj_dca"
                : isOr
                  ? "or_ccb"
                  : isWa
                    ? "wa_lni"
                    : isAz
                      ? "az_roc"
                      : isLa
                        ? "la_lslbc"
                        : isMs
                          ? "ms_sbc"
                          : isKy
                            ? "ky_dhbc"
                            : isCa
                              ? "ca_cslb"
                      : isTx
                        ? "tx_tdlr"
                        : "fl_dbpr")}
            {lic?.lastVerifiedAt
              ? ` · in our data ${formatDateTime(lic.lastVerifiedAt)}`
              : " · timestamp not on file"}
          </span>
        </li>
        {isOr ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Oregon CCB Active Licenses extract. Bond and insurance fields are as published — not a
            live certificate check. Confirm current status on the official CCB search.
          </li>
        ) : isWa ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            {WA_BOND_INSURANCE_OMISSION}
          </li>
        ) : isAz ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Arizona ROC All Current Contractors posting list. No bond, insurance, or full discipline
            in this feed. Confirm current status on the official ROC search.
          </li>
        ) : isLa ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Louisiana LSLBC official public Request Roster (Active). No trade classifications,
            qualifying parties, bond, insurance, or discipline on this export. Confirm current
            status on the official LSLBC lookup.
          </li>
        ) : isMs ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Mississippi MSBOC official exported list used for this load. No bond, insurance, or
            discipline on this extract. A miss is not proof someone is unlicensed. Confirm current
            status on the official board lookup.
          </li>
        ) : isKy ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Kentucky DHBC specialty contractor credentials only (electrical, HVAC, plumbing). No
            statewide general contractor license. No bond, insurance, or discipline on this extract.
            Confirm current status on the official DHBC search.
          </li>
        ) : isCa ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            California CSLB public list extract for high-impact counties. Bond and workers&apos; comp
            fields are as published — not live certificates. Confirm on Instant License Check.
          </li>
        ) : isTx ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            Texas has no statewide general contractor license. This profile reflects selected TDLR
            specialty trades and/or TSBPE plumbing. City/county GC registration is not fully
            covered.
          </li>
        ) : isNj ? (
          <li>
            <span className="font-medium text-[var(--text)]">Coverage note</span>
            <br />
            New Jersey verification pilot — registration and public-record extracts only. Not
            Florida-depth (no full permit history or planning journey in this pilot). Coverage
            differs by state.
          </li>
        ) : isFl ? (
          <>
            <li>
              <span className="font-medium text-[var(--text)]">Business entity (Sunbiz)</span>
              <br />
              <a href={state.entityRegistryUrl} target="_blank" rel="noreferrer">
                {state.entityRegistryLabel}
              </a>
              <br />
              <span className="text-xs">
                {ent
                  ? `Linked at high confidence · in our data ${formatDateTime(ent.lastVerifiedAt)}`
                  : "No confirmed matching record. The limitation is in the official source register."}
              </span>
            </li>
            {contractor.discipline.length > 0 ? (
              <li>
                <span className="font-medium text-[var(--text)]">Discipline</span>
                <br />
                {`Florida board discipline rows displayed on this page${
                  contractor.discipline[0]?.lastVerifiedAt
                    ? ` · latest row in our data ${formatDateTime(contractor.discipline[0].lastVerifiedAt)}`
                    : ""
                }`}
              </li>
            ) : null}
          </>
        ) : null}
      </ul>
      <p className="mt-4">
        {isOr
          ? "Always confirm current status on the official Oregon CCB search before hiring."
          : isWa
            ? "Always confirm current status on the official Washington L&I verify site before hiring."
            : isAz
              ? "Always confirm current status on the official Arizona ROC search before hiring."
              : isLa
                ? "Always confirm current status on the official LSLBC lookup before hiring."
                : isMs
                  ? "Always confirm current status on the official MSBOC lookup before hiring."
                  : isKy
                    ? "Always confirm current status on the official DHBC licensee search before hiring."
                    : isCa
                      ? "Always confirm current status on CSLB Instant License Check before hiring."
          : isTx
          ? "Always confirm current status on the official TDLR or TSBPE search before hiring."
          : isNj
            ? "Always confirm current status on official New Jersey DCA / board tools before hiring."
            : isFl
              ? "Always confirm current status on the official DBPR board and Sunbiz before hiring."
            : "Always confirm current status on the official board before hiring."}{" "}
        Educational research only — not a consumer reporting agency, not paid rankings.{" "}
        <Link href="/methodology" className="text-[var(--accent)]">
          Methodology
        </Link>
        {" · "}
        <Link href="/disclaimer" className="text-[var(--accent)]">
          Disclaimer
        </Link>
      </p>
    </aside>
  );
}
