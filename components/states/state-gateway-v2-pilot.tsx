import Link from "next/link";
import { pilotVerifyHref } from "@/lib/states/gateway-v2-links";
import { getStateGatewayV2, isPilotSlug, type PilotSlug } from "@/lib/states/gateway-v2";
import { getStateBySlug } from "@/lib/states/config";

export type GatewayOfficialLink = { href: string; label: string };
export type GatewayClassGrain = { code: string; label: string; grain: string };

/**
 * Research guide for the five authorized pilots.
 * Renders no population integers of its own. Class grains and the source
 * clock, when passed, come from the page's existing snapshot object.
 */
export function StateGatewayV2Pilot({
  slug,
  officialLinks = [],
  classGrains = [],
  sourceClock = null,
  qualifierNote = null,
}: {
  slug: PilotSlug;
  officialLinks?: readonly GatewayOfficialLink[];
  classGrains?: readonly GatewayClassGrain[];
  sourceClock?: string | null;
  qualifierNote?: string | null;
}) {
  if (!isPilotSlug(slug)) return null;
  const record = getStateGatewayV2(slug);
  if (!record?.pilot) return null;

  const evidence = record.evidenceSlug ? getStateBySlug(record.evidenceSlug) : null;
  const verifyHref = pilotVerifyHref(slug);
  const shell =
    slug === "florida"
      ? "mx-auto w-full max-w-6xl px-4 pt-8 sm:px-6"
      : slug === "wisconsin"
        ? "th-shell pt-8"
        : "mx-auto w-full max-w-[880px] px-4 pt-8 sm:px-6";
  const safeOfficial = officialLinks.filter((link) => link.href.startsWith("https://"));
  const titleId = `${slug}-gateway-v2-title`;

  return (
    <section data-state-gateway-v2={slug} aria-labelledby={titleId} className={shell}>
      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--navy)]">
        Research guide · {record.name} · not a ranking
      </p>
      <h2 id={titleId} className="mt-1 text-2xl font-bold text-[var(--navy)]">
        How to use {record.name} contractor research
      </h2>
      <div className="mt-4 max-w-3xl space-y-6 text-sm leading-relaxed text-[var(--ink,inherit)]">
        <section aria-labelledby={`${slug}-v2-purpose`}>
          <h3 id={`${slug}-v2-purpose`} className="font-semibold text-[var(--navy)]">
            Research purpose
          </h3>
          <p className="mt-2">{record.purpose}</p>
        </section>

        <section aria-labelledby={`${slug}-v2-search`}>
          <h3 id={`${slug}-v2-search`} className="font-semibold text-[var(--navy)]">
            Search
          </h3>
          <p className="mt-2">{record.searchNote}</p>
        </section>

        <section aria-labelledby={`${slug}-v2-authority`}>
          <h3 id={`${slug}-v2-authority`} className="font-semibold text-[var(--navy)]">
            Licensing authority
          </h3>
          {evidence ? (
            <p className="mt-2">
              <a
                href={evidence.boardUrl}
                className="underline underline-offset-2"
                rel="noopener noreferrer"
                target="_blank"
              >
                {evidence.boardLabel}
              </a>
              {evidence.coverageNote ? ` ${evidence.coverageNote}` : null}
            </p>
          ) : (
            <p className="mt-2">No evidence-map authority is declared for this pilot.</p>
          )}
          {safeOfficial.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {safeOfficial.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="underline underline-offset-2"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section aria-labelledby={`${slug}-v2-classes`}>
          <h3 id={`${slug}-v2-classes`} className="font-semibold text-[var(--navy)]">
            License classifications
          </h3>
          <p className="mt-2">{record.classificationsNote}</p>
          {classGrains.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {classGrains.map((row) => (
                <li key={row.code}>
                  {row.label} ({row.code}) — {row.grain} credential
                </li>
              ))}
            </ul>
          ) : null}
          {qualifierNote ? <p className="mt-2">{qualifierNote}</p> : null}
        </section>

        <section aria-labelledby={`${slug}-v2-evidence`}>
          <h3 id={`${slug}-v2-evidence`} className="font-semibold text-[var(--navy)]">
            Licensing intelligence and regulatory evidence
          </h3>
          <p className="mt-2">{record.evidenceNote}</p>
          {sourceClock ? (
            <p className="mt-2">Class-count clock from the existing snapshot: {sourceClock}.</p>
          ) : null}
        </section>

        <section aria-labelledby={`${slug}-v2-limits`}>
          <h3 id={`${slug}-v2-limits`} className="font-semibold text-[var(--navy)]">
            Coverage and limitations
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {record.coverageLimitations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby={`${slug}-v2-pathways`}>
          <h3 id={`${slug}-v2-pathways`} className="font-semibold text-[var(--navy)]">
            County, trade, and research pathways
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {record.pathways.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="underline underline-offset-2">
                  {link.label}
                </Link>
              </li>
            ))}
            {verifyHref ? (
              <li>
                <Link href={verifyHref} className="underline underline-offset-2">
                  {record.name} Verify
                </Link>
              </li>
            ) : null}
          </ul>
        </section>

        <section aria-labelledby={`${slug}-v2-hiring`}>
          <h3 id={`${slug}-v2-hiring`} className="font-semibold text-[var(--navy)]">
            Before you hire
          </h3>
          <p className="mt-2">{record.hiringGuidance}</p>
        </section>
      </div>
    </section>
  );
}
