/**
 * CON-SEO-PAGINATION-CANONICAL-PILOT-001
 *
 * Route-local page parsing for /washington/king only.
 * Does not change robots, sitemap membership, or shared pageMetadata.
 */
import { absoluteUrl } from "@/lib/site";

export type KingPageKind =
  | "absent"
  | "page1_alias"
  | "valid_page"
  | "malformed"
  | "negative_or_zero"
  | "out_of_range";

export type KingPageDecision = {
  kind: KingPageKind;
  /** Offset page. Malformed and non-positive values use page 1. Out of range keeps the integer. */
  effectivePage: number;
  canonicalPath: string;
  canonical: string;
};

function bare(path: string, kind: KingPageKind, effectivePage: number): KingPageDecision {
  return { kind, effectivePage, canonicalPath: path, canonical: absoluteUrl(path) };
}

/**
 * `lastPage` is the caller's synthetic or listing total. Null means the count
 * failed, so the canonical stays on the bare county URL. The requested integer
 * remains `effectivePage` so the route can still render that page.
 */
export function kingPageDecision(
  path: string,
  pageParam: string | undefined,
  lastPage: number | null,
): KingPageDecision {
  if (pageParam == null || pageParam.trim() === "") return bare(path, "absent", 1);
  const trimmed = pageParam.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) return bare(path, "malformed", 1);
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return bare(path, "malformed", 1);
  if (value <= 1) {
    return bare(path, value === 1 ? "page1_alias" : "negative_or_zero", 1);
  }
  if (lastPage == null || value > lastPage) return bare(path, "out_of_range", value);
  const canonicalPath = `${path}?page=${value}`;
  return {
    kind: "valid_page",
    effectivePage: value,
    canonicalPath,
    canonical: absoluteUrl(canonicalPath),
  };
}
