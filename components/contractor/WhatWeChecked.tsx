import { formatDateTime } from "@/lib/contractors/format";
import { buildSourceRegister } from "@/lib/contractors/source-register";
import type { ContractorDetail } from "@/lib/contractors/types";

export function WhatWeChecked({
  contractor,
  oshaDisplayed = false,
}: {
  contractor: ContractorDetail;
  oshaDisplayed?: boolean;
}) {
  const lic = contractor.licenses[0];
  const ent = contractor.entities[0];
  const register = buildSourceRegister(contractor, { oshaDisplayed });
  const freshest =
    [lic?.lastVerifiedAt, ent?.lastVerifiedAt, contractor.discipline[0]?.lastVerifiedAt]
      .filter(Boolean)
      .sort()
      .reverse()[0] || null;

  return (
    <section
      id="source-register"
      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 px-4 py-4 sm:px-5"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muted)]">
        Official source register
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">
        Shown means a source was rendered on this page. Not checked or not displayed is not a clear record.
      </p>
      {register.licenseOnlySentence ? (
        <p className="mt-3 text-sm leading-relaxed text-[var(--text)]">{register.licenseOnlySentence}</p>
      ) : null}
      {register.noConfirmedMatch.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--navy)]">
            No confirmed matching records
          </p>
          <ul className="mt-2 space-y-1 text-sm text-[var(--muted)]">
            {register.noConfirmedMatch.map((line) => (
              <li key={line}>· {line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
            {register.profileSpecific ? "Shown" : "Evidence on file"}
          </p>
          <ul className="mt-2 space-y-1 text-[var(--muted)]">
            {register.shown.length > 0 ? (
              register.shown.map((line) => <li key={line}>· {line}</li>)
            ) : (
              <li>· No source row is rendered above this register.</li>
            )}
          </ul>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
            {register.profileSpecific ? "Not checked or not displayed" : "Not checked here"}
          </p>
          <ul className="mt-2 space-y-1 text-[var(--muted)]">
            {register.notCheckedOrNotDisplayed.map((line) => (
              <li key={line}>· {line}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-[var(--muted)]">
        Extract freshness (latest field on this profile):{" "}
        <span className="text-[var(--text)]">{formatDateTime(freshest)}</span>
        . Always re-check official boards before hiring.
      </p>
    </section>
  );
}
