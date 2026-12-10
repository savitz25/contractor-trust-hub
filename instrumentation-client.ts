import * as Sentry from "@sentry/nextjs";
import { SENTRY_HUB } from "./lib/sentry/hub";
import { trustHubSentryOptions } from "./lib/sentry/options";
import { sentryClientDsn } from "./lib/sentry/runtime";

const dsn = sentryClientDsn();
if (dsn) {
  Sentry.init({
    ...trustHubSentryOptions(dsn),
    tracePropagationTargets: ["localhost", /^\//, SENTRY_HUB.traceHost],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
