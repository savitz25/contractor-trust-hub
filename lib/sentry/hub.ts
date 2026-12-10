/** Contractor hub policy for the shared TrustHub Sentry module. No DSN values. */
export const SENTRY_HUB = {
  id: "contractor",
  siteOrigin: "https://www.contractortrusthub.com",
  traceHost: /^https:\/\/(www\.)?contractortrusthub\.com/,
  privatePathPrefixes: ["/claim", "/auth", "/api/claim", "/api/auth", "/admin", "/my", "/api/internal"],
  /** Production traces stay at the Ask/Move low rate. Senior and Insurance set this true. */
  errorsOnly: false,
} as const;
