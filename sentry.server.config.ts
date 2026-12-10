import * as Sentry from "@sentry/nextjs";
import { trustHubSentryOptions } from "./lib/sentry/options";
import { sentryServerDsn } from "./lib/sentry/runtime";

const dsn = sentryServerDsn();
if (dsn) {
  Sentry.init({
    ...trustHubSentryOptions(dsn),
    includeLocalVariables: false,
  });
}
