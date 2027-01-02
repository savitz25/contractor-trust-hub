import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/page-meta";
import { PrivacyChoicesControl } from "@/components/analytics/privacy-choices";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description:
    "How Contractor Trust Hub uses PostHog for product analytics, what is collected, and how to opt out.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
        Legal foundation
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--text)]">Privacy</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-[var(--muted)] sm:text-base">
        This page says what product analytics does on the public site. A cookie banner is not
        shown.
      </p>

      <div className="mt-10 space-y-8 text-sm leading-relaxed text-[var(--muted)]">
        <section>
          <h2 className="text-lg font-semibold text-[var(--text)]">Analytics and cookies</h2>
          <p className="mt-2">
            Product analytics is off by default. It runs only after we turn on a separate activation
            setting, only on www.contractortrusthub.com, and never on preview or test versions of the
            site. A project key alone does not start it, and this page is not permission to track
            visitors.
          </p>
          <p className="mt-2">
            When it is on, we use PostHog (United States) for product analytics. Events can include
            pages viewed, clicks on links and buttons, time on a page, device and browser type, and an
            anonymous id stored in local storage and a cookie. Contractor Trust Hub analytics is
            anonymous: events are not linked to your account. Session recording, heatmaps, surveys, and
            error capture are off.
          </p>
          <p className="mt-2">
            Before an event leaves your browser, we remove names, email addresses, phone numbers,
            street addresses and ZIP codes, search and question text, notes, passwords, sign-in codes,
            and tokens. Web addresses keep only the page path and the utm_source, utm_medium, and
            utm_campaign campaign tags; every other URL parameter and any # fragment is removed. On
            account and project pages we send only a general page name, never a record id. Sign-in,
            sign-in callback, and account-handoff pages are never recorded. If an event cannot be
            cleaned with certainty, it is not sent.
          </p>
          <p className="mt-2">
            Each event asks PostHog not to add a location from the network address. PostHog can still
            receive that address with the request, and whether it is stored is a PostHog project
            setting that this site does not change. Retention follows the PostHog project settings.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-[var(--text)]">Your choices</h2>
          <p className="mt-2">
            If your browser sends Global Privacy Control or Do Not Track, analytics stays off and this
            site makes no requests to PostHog. There is no override. Blocking cookies also turns
            analytics off.
          </p>
          <p className="mt-2">
            You can opt out at any time with Privacy choices below, or from the Privacy choices link at
            the bottom of every page. The opt-out takes effect immediately, including in other open tabs
            where your browser allows it, clears PostHog data stored in this browser, and is remembered
            in this browser for 12 months. If your browser blocks storage, analytics stays off. The
            opt-out covers Contractor Trust Hub only; other Trust Hub sites keep their own setting.
          </p>
          <p className="mt-2">
            A cookie banner is not shown. This disclosure is not a record of visitor consent.
          </p>
          <div className="mt-4">
            <PrivacyChoicesControl />
          </div>
        </section>
      </div>
    </main>
  );
}
