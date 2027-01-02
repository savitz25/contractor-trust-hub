import type { Metadata } from "next";
import Link from "next/link";

import { ASK_MY_TRUSTHUB_URL, handoffErrorCopy } from "@/lib/my-contractor/linking/handoff-error-copy";

export const metadata: Metadata = {
  title: "Ask sign-in did not finish — My Contractor",
  description: "The Ask Trust Hub sign-in to Contractor Trust Hub did not finish.",
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function MyContractorHandoffErrorPage({ searchParams }: Props) {
  const params = await searchParams;
  const raw = params.reason;
  const reason = typeof raw === "string" ? raw : null;
  const copy = handoffErrorCopy(reason);

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
        My Contractor
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
        {copy.title}
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--muted)] sm:text-[15px]">
        {copy.body}
      </p>
      <p className="mt-6 flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:gap-2">
        <a
          href={ASK_MY_TRUSTHUB_URL}
          className="inline-flex min-h-11 items-center font-medium text-[var(--accent)] hover:underline"
        >
          Open My TrustHub on Ask Trust Hub
        </a>
        <span className="hidden text-[var(--muted)] sm:inline" aria-hidden="true">
          ·
        </span>
        <Link
          href="/my-contractor"
          className="inline-flex min-h-11 items-center font-medium text-[var(--accent)] hover:underline"
        >
          Sign in to Contractor Trust Hub
        </Link>
      </p>
    </main>
  );
}
