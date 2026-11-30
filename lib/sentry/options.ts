import type { HttpBodyCollectionTarget, TransactionEvent } from "@sentry/core";
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";
import { SENTRY_HUB } from "./hub";
import { scrubTrustHubSentryBreadcrumb, scrubTrustHubSentryEvent, type SentryLikeBreadcrumb, type SentryLikeEvent } from "./privacy";
import { sentryEnvironment, sentryRelease, sentryTracesSampleRate, shouldDropSentryTransaction } from "./runtime";

/** Conservative opt-out matching sendDefaultPii: false. Do not pass a partial object. */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  httpBodies: [] as HttpBodyCollectionTarget[],
  httpHeaders: { deny: ["authorization", "cookie", "set-cookie", "forwarded", "-ip", "remote-", "via", "-user"] },
  cookies: { deny: ["forwarded", "-ip", "remote-", "via", "-user", "sb-", "auth"] },
  urlQueryParams: {
    deny: ["q", "query", "question", "email", "token", "code", "password", "note", "notes", "phone", "address", "forwarded", "-ip"],
  },
};

export function trustHubSentryOptions(dsn: string) {
  const tracesSampleRate = sentryTracesSampleRate();
  return {
    dsn,
    environment: sentryEnvironment(),
    release: sentryRelease(),
    sendDefaultPii: false as const,
    enableLogs: false,
    sendClientReports: true,
    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate,
    tracesSampler: ({
      name,
      inheritOrSampleWith,
    }: {
      name: string;
      inheritOrSampleWith: (fallbackRate: number) => number;
    }) => {
      if (SENTRY_HUB.errorsOnly || shouldDropSentryTransaction(name)) return 0;
      return inheritOrSampleWith(tracesSampleRate);
    },
    beforeSend(event: ErrorEvent) {
      return scrubTrustHubSentryEvent(event as unknown as SentryLikeEvent) as unknown as ErrorEvent;
    },
    beforeSendTransaction(event: TransactionEvent) {
      return scrubTrustHubSentryEvent(event as unknown as SentryLikeEvent) as unknown as TransactionEvent;
    },
    beforeBreadcrumb(breadcrumb: Breadcrumb) {
      return scrubTrustHubSentryBreadcrumb(breadcrumb as SentryLikeBreadcrumb);
    },
    initialScope: {
      tags: {
        hub: SENTRY_HUB.id,
      },
    },
  };
}
