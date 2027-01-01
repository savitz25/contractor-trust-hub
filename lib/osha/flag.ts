/**
 * CON-OSHA-001 profile gate.
 * Default off. Invalid values fail closed. This flag is not a shared rollout switch.
 */
export const OSHA_PROFILE_FLAG = "CON_OSHA_001_PROFILE";
export const OSHA_DETAIL_FLAG = "CON_OSHA_001B_DETAIL";
export const OSHA_PROFILE_STATES_FLAG = "CON_OSHA_PROFILE_STATES";

export const OSHA_KNOWN_STATES = ["FL", "NJ", "CA", "VA", "LA", "NV", "AZ", "TN"] as const;
export type OshaKnownState = (typeof OSHA_KNOWN_STATES)[number];
const KNOWN_STATE_SET = new Set<string>(OSHA_KNOWN_STATES);
const DEFAULT_PUBLISHED_STATES = ["FL", "NJ"] as const;

/**
 * CON-OSHA-002 publication code allow-list.
 * CON_OSHA_PROFILE_STATES can only narrow this list.
 * CA is allow-listed and stays unpublished until that env var includes CA.
 * Adding a state requires a reviewed change that cites that state's Founder publication GO.
 */
export const OSHA_PUBLISHABLE_STATES = ["FL", "NJ", "CA", "VA", "LA", "NV", "AZ", "TN"] as const;
export type OshaPublishableState = (typeof OSHA_PUBLISHABLE_STATES)[number];
const PUBLISHABLE_STATE_SET = new Set<string>(OSHA_PUBLISHABLE_STATES);

export function isOshaPublishableState(state: string | null | undefined): state is OshaPublishableState {
  return PUBLISHABLE_STATE_SET.has((state || "").trim().toUpperCase());
}

const ON = new Set(["1", "true", "yes", "on"]);
const OFF = new Set(["0", "false", "no", "off"]);

export function oshaProfileFlag(
  env: Record<string, string | undefined> = process.env,
): "on" | "off" {
  const raw = env[OSHA_PROFILE_FLAG];
  if (raw == null || raw.trim() === "") return "off";
  const value = raw.trim().toLowerCase();
  if (ON.has(value)) return "on";
  if (OFF.has(value)) return "off";
  return "off";
}

export function isOshaProfileEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return oshaProfileFlag(env) === "on";
}

/**
 * States that may render an OSHA profile. Blank stays FL and NJ.
 * Any unknown token, including MA, GA, OH, and NC, fails closed to FL and NJ.
 * A valid list always keeps the live FL and NJ pilot.
 * A known token outside OSHA_PUBLISHABLE_STATES is ignored.
 * CA publishes only when the env list includes CA.
 */
export function oshaPublishedStates(
  env: Record<string, string | undefined> = process.env,
): readonly OshaPublishableState[] {
  const raw = env[OSHA_PROFILE_STATES_FLAG];
  if (raw == null || raw.trim() === "") return DEFAULT_PUBLISHED_STATES;
  const tokens = raw.split(",").map((token) => token.trim().toUpperCase()).filter(Boolean);
  if (tokens.length === 0 || tokens.some((token) => !KNOWN_STATE_SET.has(token))) {
    return DEFAULT_PUBLISHED_STATES;
  }
  const allowed = new Set<string>(tokens);
  return OSHA_PUBLISHABLE_STATES.filter(
    (state) => state === "FL" || state === "NJ" || allowed.has(state),
  );
}

/** Detail data has its own rollout gate and is disabled unless explicitly enabled. */
export function isOshaDetailEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env[OSHA_DETAIL_FLAG];
  if (raw == null || raw.trim() === "") return false;
  return ON.has(raw.trim().toLowerCase());
}

/** Showcase route only. Production always refuses, including a contradictory NODE_ENV. */
export function oshaPreviewShowcaseAllowed(env: {
  NODE_ENV?: string;
  VERCEL_ENV?: string;
}): boolean {
  if (env.VERCEL_ENV === "production") return false;
  if (env.NODE_ENV === "development") return true;
  return env.VERCEL_ENV === "preview";
}
