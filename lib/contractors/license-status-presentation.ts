/**
 * Present-tense license wording for Trust Report surfaces.
 * The official board word still comes from authoritativeLicenseStatus.
 * This module does not relabel a license, write a record, or decide index eligibility.
 */

import { formatDate } from "@/lib/contractors/format";
import {
  authoritativeLicenseStatus,
  isCurrentOrActiveStatusWord,
  profileSourcePhrase,
  type LicenseStatusInput,
  type LicenseStatusPresentation,
} from "@/lib/contractors/license-status";
import type { EvidenceStateSlug } from "@/lib/states/evidence-copy";

export type ExpirationCalendarState = "missing" | "invalid" | "future" | "boundary" | "passed";

export type PresentLicenseStatusInput = LicenseStatusInput & {
  expirationDate?: string | Date | null;
  lastVerifiedAt?: string | Date | null;
  /**
   * Comparison clock only. Never rendered as the source date or as a verification date.
   * Tests pass a fixed clock. The default is the runtime clock.
   */
  now?: Date;
  /** Existing official board verify URL. Not invented here. */
  verifyUrl?: string | null;
  /** Overrides the phrase derived from slug. */
  sourcePhrase?: string | null;
  slug?: EvidenceStateSlug | null;
};

export type PresentLicenseStatus = LicenseStatusPresentation & {
  expirationState: ExpirationCalendarState;
  /** Formatted lastVerifiedAt. Null when the extract has no usable verification date. */
  sourceDateLabel: string | null;
  /** Formatted expiration when the calendar day is real. */
  expirationLabel: string | null;
  /** Exact Current or Active, and the recorded expiration day is before the comparison day. */
  withholdPresentCurrent: boolean;
  /** StatusBadge tone key. Not a substitute for the official word. */
  badgeStatus: string;
  /** Short phrase for badges, headers, and titles. */
  displayPhrase: string;
  /** Title suffix after the license number. */
  titleStatus: string;
  /** Historical attribution. Does not use the comparison clock as a source date. */
  attribution: string;
  /** Set only when the recorded expiration day has passed. */
  renewalNote: string | null;
  /** Set only when a value is present and is not a real calendar day. */
  invalidNote: string | null;
};

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;

function calendarDayNumber(year: number, month: number, day: number): number {
  return year * 10000 + month * 100 + day;
}

function isRealUtcDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

function dayFromDate(value: Date): { kind: "invalid" | "day"; day: number } {
  if (Number.isNaN(value.getTime())) return { kind: "invalid", day: 0 };
  return {
    kind: "day",
    day: calendarDayNumber(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate()),
  };
}

/** UTC calendar day, using the same Date parsing as formatDate. Impossible YYYY-MM-DD values stay invalid. */
export function utcCalendarDay(
  value: string | Date | null | undefined,
): { kind: "missing" | "invalid" | "day"; day: number } {
  if (value == null) return { kind: "missing", day: 0 };
  if (value instanceof Date) return dayFromDate(value);
  const raw = value.trim();
  if (!raw) return { kind: "missing", day: 0 };
  const match = raw.match(ISO_DAY);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isRealUtcDay(year, month, day)) return { kind: "invalid", day: 0 };
    if (/[T\s]/.test(raw.slice(10))) {
      return dayFromDate(new Date(raw));
    }
    return { kind: "day", day: calendarDayNumber(year, month, day) };
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { kind: "invalid", day: 0 };
  return dayFromDate(parsed);
}

export function expirationCalendarState(
  expirationDate: string | Date | null | undefined,
  now: Date,
): ExpirationCalendarState {
  const expiration = utcCalendarDay(expirationDate);
  if (expiration.kind !== "day") return expiration.kind;
  const today = dayFromDate(now);
  if (today.kind !== "day") return "invalid";
  if (expiration.day > today.day) return "future";
  if (expiration.day === today.day) return "boundary";
  return "passed";
}

function usableSourceDate(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === "string" && !value.trim()) return null;
  if (utcCalendarDay(value).kind !== "day") return null;
  const formatted = formatDate(value);
  return formatted === "—" ? null : formatted;
}

/**
 * One presentation for the badge, header, summary, title, description, and structured data.
 * Official word is preserved. A passed expiration withholds only a present-tense Current or Active claim.
 */
export function presentLicenseStatus(input: PresentLicenseStatusInput): PresentLicenseStatus {
  const official = authoritativeLicenseStatus(input);
  const now = input.now ?? new Date();
  const expirationState = expirationCalendarState(input.expirationDate, now);
  const sourceDateLabel = usableSourceDate(input.lastVerifiedAt);
  const expirationLabel =
    expirationState === "future" || expirationState === "boundary" || expirationState === "passed"
      ? formatDate(input.expirationDate)
      : null;
  const withholdPresentCurrent =
    expirationState === "passed" && isCurrentOrActiveStatusWord(official.word);
  const displayPhrase = withholdPresentCurrent ? `recorded ${official.word}` : official.word;
  const source =
    (input.sourcePhrase || "").trim() ||
    (input.slug ? profileSourcePhrase(input.slug, official.word) : "extract");
  const attribution = sourceDateLabel
    ? `${displayPhrase} in the ${source} extract, verified ${sourceDateLabel}`
    : expirationState === "passed" || expirationState === "invalid"
      ? `${displayPhrase} in the ${source} extract. A verification date is not in the extract`
      : `${displayPhrase} in the ${source} extract`;
  const verifyUrl = (input.verifyUrl || "").trim();
  const renewalNote =
    expirationState === "passed" && expirationLabel && expirationLabel !== "—"
      ? `The recorded expiration of ${expirationLabel} has passed. Current renewal status requires official verification${
          verifyUrl ? ` at ${verifyUrl}` : ""
        }.`
      : null;
  const invalidNote =
    expirationState === "invalid"
      ? "The expiration value in the extract is not a usable date."
      : null;

  return {
    ...official,
    expirationState,
    sourceDateLabel,
    expirationLabel: expirationLabel === "—" ? null : expirationLabel,
    withholdPresentCurrent,
    badgeStatus: displayPhrase,
    displayPhrase,
    titleStatus: displayPhrase,
    attribution,
    renewalNote,
    invalidNote,
  };
}
