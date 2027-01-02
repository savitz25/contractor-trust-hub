'use client';

import { useEffect, useState } from 'react';
import { privacySignalBlocksPosthog } from '@/lib/analytics/environment';
import { ANALYTICS_BRAND_TITLE } from '@/lib/analytics/hub-config';
import { shutdownPosthogForPrivacy } from '@/lib/analytics/posthog-browser';
import {
  analyticsOptOutExpiresAt,
  clearAnalyticsOptOut,
  readAnalyticsOptOut,
  setAnalyticsOptOut,
  subscribeAnalyticsOptOut,
} from '@/lib/analytics/privacy-choices';

type ChoiceState = 'loading' | 'signal' | 'opted_out' | 'unknown' | 'active';

function currentState(): ChoiceState {
  if (privacySignalBlocksPosthog()) return 'signal';
  const optOut = readAnalyticsOptOut();
  if (optOut === 'opted_out') return 'opted_out';
  if (optOut === 'unknown') return 'unknown';
  return 'active';
}

function formatDate(date: Date | null): string | null {
  if (!date) return null;
  try {
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return null;
  }
}

/**
 * Privacy choices: opt out of product analytics for this hub.
 * The choice applies at once, in every open tab where the browser allows it,
 * and is remembered in this browser for 12 months.
 */
export function PrivacyChoicesControl({ id = 'privacy-choices' }: { id?: string }) {
  const [state, setState] = useState<ChoiceState>('loading');
  const [saveFailed, setSaveFailed] = useState(false);
  const [expires, setExpires] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => {
      setState(currentState());
      setExpires(formatDate(analyticsOptOutExpiresAt()));
    };
    refresh();
    return subscribeAnalyticsOptOut(refresh);
  }, []);

  const optOut = () => {
    const saved = setAnalyticsOptOut();
    shutdownPosthogForPrivacy();
    setSaveFailed(!saved);
    setState(currentState());
    setExpires(formatDate(analyticsOptOutExpiresAt()));
  };

  const optIn = () => {
    clearAnalyticsOptOut();
    setSaveFailed(false);
    setState(currentState());
    setExpires(null);
  };

  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      data-privacy-choices-state={state}
      className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700"
    >
      <h2 id={`${id}-heading`} className="text-base font-semibold text-slate-900">
        Privacy choices
      </h2>
      {state === 'loading' ? <p className="mt-2">Checking this browser&apos;s privacy settings…</p> : null}
      {state === 'signal' ? (
        <p className="mt-2" data-privacy-signal-honored="true">
          Your browser is sending a Global Privacy Control or Do Not Track signal. We honor it: product
          analytics stays off in this browser, and nothing is sent to our analytics provider.
        </p>
      ) : null}
      {state === 'unknown' ? (
        <p className="mt-2">
          This browser is not letting us read its storage, so product analytics stays off.
        </p>
      ) : null}
      {state === 'opted_out' ? (
        <>
          <p className="mt-2">
            You have opted out of product analytics on {ANALYTICS_BRAND_TITLE}.
            {saveFailed
              ? ' This browser blocked saving the choice, so it applies to this visit only.'
              : expires
                ? ` We remember this choice in this browser until ${expires}.`
                : ' We remember this choice in this browser for 12 months.'}
          </p>
          <button
            type="button"
            onClick={optIn}
            className="mt-3 inline-flex min-h-10 items-center rounded-md border border-slate-300 px-3 font-medium text-slate-900 hover:bg-slate-50"
          >
            Allow analytics again
          </button>
        </>
      ) : null}
      {state === 'active' ? (
        <>
          <p className="mt-2">
            Product analytics helps us see which pages are useful. It never includes names, email
            addresses, phone numbers, search or question text, or account details. You can opt out at
            any time.
          </p>
          <button
            type="button"
            onClick={optOut}
            className="mt-3 inline-flex min-h-10 items-center rounded-md bg-slate-900 px-3 font-medium text-white hover:bg-slate-700"
          >
            Opt out of analytics
          </button>
        </>
      ) : null}
    </section>
  );
}
