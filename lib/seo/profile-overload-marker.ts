/** ASCII token rendered only when a profile render hit database overload. */
export const PROFILE_OVERLOAD_MARKER = "cth-profile-overload";

/** Inner render request. Proxy must not rewrite it again. */
export const PROFILE_RENDER_HEADER = "x-cth-profile-render";

/** Set by proxy on the rewrite. Direct calls to the document route are not profiles. */
export const PROFILE_SHELL_HEADER = "x-cth-profile-shell";

export function profileDocumentPath(slug: string): string {
  return `/api/profile-document/${encodeURIComponent(slug)}`;
}

export function bodyMarksProfileOverload(body: Uint8Array | string): boolean {
  const text = typeof body === "string" ? body : new TextDecoder().decode(body);
  return text.includes(PROFILE_OVERLOAD_MARKER);
}
