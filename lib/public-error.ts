/**
 * Fixed public strings and an allowlist for application error codes.
 * Database driver text is not a public error code.
 */

export function publicDbFallbackMessage(): string {
  return "database error";
}

export function publicProfileDbMessage(): string {
  return "Database connection failed.";
}

/**
 * Application failures use a single token, or token:token.
 * A driver message that contains a host, secret, or SQL does not match.
 */
export function isSafeApplicationErrorCode(message: string, prefixes: readonly string[]): boolean {
  if (!/^[a-z0-9_]+(?::[a-z0-9_]+)?$/.test(message)) return false;
  return prefixes.some((prefix) => message.startsWith(prefix));
}
