import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { StudioResults } from "@/components/studios/StudioResults";
import { parseStudioQuery } from "@/lib/studios/context";
import { getStudioBySlug, listStudios } from "@/lib/studios/registry";
import { absoluteUrl } from "@/lib/site";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export function generateStaticParams() {
  return listStudios().map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const path = `/studios/${slug}/results`;
  const canonical = absoluteUrl(path);
  return {
    title: "Studio results — planning range & verified contractors",
    robots: { index: false, follow: true },
    alternates: { canonical },
    openGraph: { url: canonical },
  };
}

export default async function StudioResultsPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const studio = getStudioBySlug(slug);
  if (!studio) notFound();

  const sp = await searchParams;
  const answers = parseStudioQuery(slug, sp);
  if (!answers) {
    redirect(`/studios/${slug}`);
  }

  return (
    <main>
      <section className="border-b border-[var(--border)]">
        <div className="mx-auto max-w-6xl px-4 pb-6 pt-10 sm:px-6 sm:pt-12">
          <nav className="text-xs font-medium text-[var(--muted)]">
            <Link href="/studios" className="no-underline hover:text-[var(--navy)]">
              Studios
            </Link>
            <span className="mx-2 opacity-50">/</span>
            <Link href={`/studios/${slug}`} className="no-underline hover:text-[var(--navy)]">
              {studio.shortName}
            </Link>
            <span className="mx-2 opacity-50">/</span>
            <span className="text-[var(--text)]">Results</span>
          </nav>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
            {studio.name} results
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">
            Planning guidance · license verification evidence · optional controlled introduction
          </p>
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <Suspense
          fallback={
            <div className="rounded-3xl border border-[var(--border)] bg-white p-8 text-center text-sm text-[var(--muted)]">
              Loading studio results...
            </div>
          }
        >
          <StudioResults studioSlug={slug} answers={answers} />
        </Suspense>
      </section>
    </main>
  );
}
