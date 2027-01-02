import Link from "next/link";
import { BrandLogo } from "@/components/BrandLogo";
import { CONTRACTOR_NETWORK_LINKS } from "@/lib/network/network-links";
import { getLiveVerifyNavLinks } from "@/lib/states/config";
import { PUBLIC_CONTACT_EMAIL } from "@/lib/site";
import { MY_CONTRACTOR_PATH, ONE_ACCOUNT_PRESENTATION } from "@/lib/my-trusthub/one-account";

const planLinks = [
  { href: "/plan/start", label: "Plan a project" },
  { href: "/plan", label: "Florida plan intake" },
  { href: "/studios", label: "Project Studios" },
  { href: "/studio/kitchen", label: "Kitchen calculator" },
  { href: "/studio/bathroom", label: "Bathroom calculator" },
  { href: "/tools/scope-builder", label: "Scope Builder" },
  { href: "/property", label: "Check my address" },
  { href: "/tools/permit-planner", label: "Permit planner" },
] as const;

const decideLinks = [
  { href: "/tools/quote-analyzer", label: "Quote Analyzer" },
  { href: "/tools/compare-bids", label: "Compare bids" },
  { href: "/tools/pre-hire-checklist", label: "Pre-hire checklist" },
  { href: "/tools", label: "All decision tools" },
] as const;

const protectLinks = [
  { href: "/tools/contract-analyzer", label: "Contract Analyzer" },
  { href: "/projects", label: "Projects" },
  { href: MY_CONTRACTOR_PATH, label: "My Contractor" },
  { href: "/watch", label: "Watched contractors" },
  { href: "/passport", label: "Home Passport" },
  { href: "/account", label: ONE_ACCOUNT_PRESENTATION ? "Workspace sync & alerts" : "Account & alerts" },
] as const;

export function SiteFooter() {
  const verifyLinks = getLiveVerifyNavLinks();
  const researchLinks = [
    ...verifyLinks,
    { href: "/washington", label: "Washington contractor research" },
    { href: "/arizona", label: "Arizona contractor research" },
    { href: "/texas", label: "Texas contractor research" },
    { href: "/texas/austin", label: "Austin contractor research" },
    { href: "/california", label: "California contractor research" },
    { href: "/california/san-francisco", label: "San Francisco contractor research" },
    { href: "/california/los-angeles", label: "Los Angeles city contractor research" },
    { href: "/florida", label: "Browse Florida" },
    { href: "/new-jersey", label: "New Jersey construction research" },
    { href: "/oregon", label: "Oregon contractor research" },
    { href: "/pennsylvania", label: "Pennsylvania contractor research" },
    { href: "/north-carolina", label: "North Carolina contractor research" },
    { href: "/ohio", label: "Ohio contractor research" },
    { href: "/guides", label: "Homeowner guides" },
    { href: "/tools/coverage", label: "Where we cover" },
    { href: "/methodology", label: "Trust standards" },
    { href: "/independence", label: "Independence" },
  ];

  const columns = [
    { title: "Research", links: researchLinks },
    { title: "Plan", links: planLinks },
    { title: "Decide", links: decideLinks },
    { title: "Protect & records", links: protectLinks },
  ];

  return (
    <footer className="mt-auto border-t border-[var(--border)] bg-[var(--bg-elevated)]">
      <div className="th-shell py-10">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-6">
          <div className="sm:col-span-2 lg:col-span-2">
            <BrandLogo height={56} surface="onLight" lockup="full" />
            <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
              Independent research using official public records — not a marketplace, not paid
              rankings, not a lead board.
            </p>
            <p className="mt-3 text-xs text-[var(--muted)]">
              Part of the{" "}
              <a
                href="https://www.asktrusthub.com"
                className="font-medium text-[var(--navy)] underline-offset-2 hover:underline"
                target="_blank"
                rel="noreferrer"
              >
                Ask Trust Hub
              </a>{" "}
              network.
            </p>
            <ul className="mt-4 space-y-1.5 text-xs text-[var(--muted)]">
              <li>
                <a href={`mailto:${PUBLIC_CONTACT_EMAIL}`} className="hover:underline">
                  {PUBLIC_CONTACT_EMAIL}
                </a>
              </li>
              <li>
                <Link href="/privacy" className="hover:underline">
                  Privacy
                </Link>
                {" · "}
                <Link href="/privacy#privacy-choices" className="hover:underline" data-privacy-choices-link="">
                  Privacy choices
                </Link>
                {" · "}
                <Link href="/disclaimer" className="hover:underline">
                  Disclaimer
                </Link>
                {" · "}
                <Link href="/corrections" className="hover:underline">
                  Corrections
                </Link>
                {" · "}
                <Link href="/about" className="hover:underline">
                  About
                </Link>
              </li>
              <li>
                <a
                  href="https://www2.myfloridalicense.com/construction-industry/"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  Florida DBPR Construction
                </a>
              </li>
              <li>
                <a
                  href="https://dos.fl.gov/sunbiz/"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  Florida Sunbiz
                </a>
              </li>
            </ul>
          </div>

          {columns.map((col) => (
            <div key={col.title}>
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                {col.title}
              </p>
              <ul className="mt-3 space-y-2 text-sm">
                {col.links.map((l) => (
                  <li key={l.href + l.label}>
                    <Link
                      href={l.href}
                      className="text-[var(--text)] no-underline hover:underline"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-8 border-t border-[var(--border)] pt-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            Our network
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--muted)]">
            {CONTRACTOR_NETWORK_LINKS.map((hub) => (
              <li key={hub.id}>
                <a
                  href={hub.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--text)] no-underline hover:underline"
                >
                  {hub.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
