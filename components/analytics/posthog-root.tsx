"use client";

import React, { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  bindAnalyticsEnvironment,
  isPosthogExcludedPath,
  privacySignalBlocksPosthog,
  shouldEnablePosthog,
  type AnalyticsEnvironment,
} from "@/lib/analytics/environment";
import {
  getPosthogBrowser,
  peekPosthogBrowser,
  shutdownPosthogForPrivacy,
  watchPosthogOptOut,
} from "@/lib/analytics/posthog-browser";
import { captureSanitizedPageview } from "@/lib/analytics/trusthub";

function PosthogPageviews() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const path = pathname || "/";
    if (isPosthogExcludedPath(path)) {
      // Client-side navigation onto an excluded route: stop anything in flight.
      peekPosthogBrowser()?.stopSessionRecording();
      return;
    }
    if (!shouldEnablePosthog()) return;
    void getPosthogBrowser()
      .then((posthog) => {
        if (!posthog) return;
        captureSanitizedPageview(path, window.location.href);
      })
      .catch(() => undefined);
  }, [pathname, searchParams]);

  return null;
}

export function PosthogRoot({ environment }: { environment: AnalyticsEnvironment }) {
  bindAnalyticsEnvironment(environment);
  useEffect(() => {
    bindAnalyticsEnvironment(environment);
    watchPosthogOptOut();
    if (privacySignalBlocksPosthog()) {
      // GPC or DNT: make sure no PostHog state is left from an earlier visit.
      shutdownPosthogForPrivacy();
      return;
    }
    if (!shouldEnablePosthog()) return;
    void getPosthogBrowser().catch(() => undefined);
  }, [environment]);
  return (
    <Suspense fallback={null}>
      <PosthogPageviews />
    </Suspense>
  );
}
