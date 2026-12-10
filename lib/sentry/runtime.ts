import { SENTRY_HUB } from "./hub";

export type SentryEnvironment = "production" | "preview" | "development";

/** Browser DSN. Empty when NEXT_PUBLIC_SENTRY_DSN is unset, so the client SDK stays off. */
export function sentryClientDsn(): string {
  return (process.env.NEXT_PUBLIC_SENTRY_DSN || "").trim();
}

/** Server and edge DSN. Empty when both names are unset, so those SDKs stay off. */
export function sentryServerDsn(): string {
  return (process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "").trim();
}

export function sentryRelease(): string | undefined {
  const sha = (
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
    ""
  ).trim();
  return sha || undefined;
}

export function sentryEnvironment(): SentryEnvironment {
  const raw = (process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV || "").trim();
  if (raw === "production" || raw === "preview") return raw;
  return "development";
}

/**
 * Low traces sample. Production 0.1 matches the Ask/Move band.
 * Preview is lower. Development is 0 so a laptop cannot emit traces.
 * errorsOnly hubs (Senior, and Insurance client) stay at 0 in every environment.
 */
export function sentryTracesSampleRate(env: SentryEnvironment = sentryEnvironment()): number {
  if (SENTRY_HUB.errorsOnly) return 0;
  if (env === "production") return 0.1;
  if (env === "preview") return 0.05;
  return 0;
}

export function shouldDropSentryTransaction(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes("/sentry-tunnel") ||
    lower.includes("/monitoring") ||
    lower.includes("/api/cron") ||
    lower.includes("healthcheck") ||
    lower.includes("/health")
  );
}
