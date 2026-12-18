import { ToolError } from "../types.js";

/** Fixed offset of `Asia/Kolkata` in milliseconds (+05:30; India does not observe DST). */
const KOLKATA_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_DMY_DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const NAIVE_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const OFFSET_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?([Zz]|([+-])(\d{2}):(\d{2}))$/;

/**
 * Calendar date components in `Asia/Kolkata`.
 */
export interface KolkataCalendarParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly yearMonth: string;
  readonly dateStr: string;
}

/**
 * Checks whether a Gregorian year/month/day triple represents a real calendar date.
 *
 * @param year - Four-digit Gregorian year.
 * @param month - 1-based month (`1..12`).
 * @param day - 1-based day of month (`1..31`).
 * @returns `true` if the date exists on the calendar.
 */
export function isValidCalendarDate(
  year: number,
  month: number,
  day: number
): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return false;
  }
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysPerMonth = [
    31,
    isLeap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31
  ];
  const maxDay = daysPerMonth[month - 1];
  return maxDay !== undefined && day <= maxDay;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Normalizes a dataset date string (`YYYY-MM-DD` or `DD/MM/YYYY`) into ISO `YYYY-MM-DD`.
 *
 * @param raw - Raw date string from JSON storage.
 * @returns Canonical `YYYY-MM-DD` date string.
 */
export function normalizeDatasetDate(raw: string): string {
  const trimmed = raw.trim();
  const isoMatch = ISO_DATE_ONLY_RE.exec(trimmed);
  if (isoMatch !== null) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new Error(`Invalid ISO calendar date in dataset: ${raw}`);
    }
    return `${String(year)}-${pad2(month)}-${pad2(day)}`;
  }

  const dmyMatch = SLASH_DMY_DATE_RE.exec(trimmed);
  if (dmyMatch !== null) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new Error(`Invalid DD/MM/YYYY calendar date in dataset: ${raw}`);
    }
    return `${String(year)}-${pad2(month)}-${pad2(day)}`;
  }

  throw new Error(`Unrecognized date format in dataset: ${raw}`);
}

/**
 * Validates a tool input date parameter strictly as a real `YYYY-MM-DD` calendar date.
 *
 * @param raw - Input date string supplied by the model.
 * @param fieldName - Parameter name (`"from"` or `"to"`) for clear error reporting.
 * @returns Validated `YYYY-MM-DD` string.
 */
export function parseStrictDateArg(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  const match = ISO_DATE_ONLY_RE.exec(trimmed);
  if (match === null) {
    throw new ToolError(
      "invalid_request",
      `Parameter '${fieldName}' must be formatted as YYYY-MM-DD (received '${trimmed}').`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new ToolError(
      "invalid_request",
      `Parameter '${fieldName}' is not a valid calendar date ('${trimmed}').`
    );
  }
  return `${String(year)}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Parses an ISO-8601 timestamp with explicit timezone (`Z` or `[+-]HH:MM`) into UTC epoch ms.
 *
 * @param raw - ISO-8601 timestamp string.
 * @returns UTC epoch milliseconds.
 */
export function parseIsoTimestampMs(raw: string): number {
  const trimmed = raw.trim();
  const match = OFFSET_ISO_DATETIME_RE.exec(trimmed);
  if (match === null) {
    throw new Error(`Invalid ISO-8601 timestamp with offset: ${raw}`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const msRaw = match[7] !== undefined ? match[7].padEnd(3, "0") : "000";
  const millisecond = Number(msRaw);

  if (
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new Error(`Out-of-range calendar or clock value in timestamp: ${raw}`);
  }

  let offsetMinutes = 0;
  if (match[8]?.toUpperCase() !== "Z") {
    const sign = match[9] === "-" ? -1 : 1;
    const offHour = Number(match[10]);
    const offMin = Number(match[11]);
    if (offHour > 23 || offMin > 59) {
      throw new Error(`Invalid timezone offset in timestamp: ${raw}`);
    }
    offsetMinutes = sign * (offHour * 60 + offMin);
  }

  const utcWallMs = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    second,
    millisecond
  );
  return utcWallMs - offsetMinutes * 60 * 1000;
}

/**
 * Validates and normalizes `new_datetime` passed to `reschedule_session`.
 *
 * - Date-only inputs (`YYYY-MM-DD`) raise `needs_clarification` because the time of day is missing.
 * - Timezone-naive ISO datetimes (`YYYY-MM-DDTHH:MM[:SS]`) assume the programme timezone (`+05:30`).
 * - Offset-bearing ISO datetimes (`Z` or `[+-]HH:MM`) are strictly calendar-validated.
 *
 * @param raw - Raw `new_datetime` argument.
 * @returns Normalized ISO-8601 string and UTC epoch milliseconds.
 */
export function parseRescheduleDatetime(raw: string): {
  readonly normalizedIso: string;
  readonly epochMs: number;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ToolError(
      "invalid_request",
      "Parameter 'new_datetime' cannot be empty."
    );
  }

  const dateOnlyMatch = ISO_DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch !== null) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new ToolError(
        "invalid_request",
        `Parameter 'new_datetime' contains an invalid calendar date ('${trimmed}').`
      );
    }
    throw new ToolError(
      "needs_clarification",
      `Date '${trimmed}' does not include a time of day. Ask the user what time they prefer and pass a full ISO-8601 datetime (e.g. ${trimmed}T17:30:00+05:30).`
    );
  }

  const naiveMatch = NAIVE_ISO_DATETIME_RE.exec(trimmed);
  if (naiveMatch !== null) {
    const year = Number(naiveMatch[1]);
    const month = Number(naiveMatch[2]);
    const day = Number(naiveMatch[3]);
    const hour = Number(naiveMatch[4]);
    const minute = Number(naiveMatch[5]);
    const second = naiveMatch[6] !== undefined ? Number(naiveMatch[6]) : 0;
    if (
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      throw new ToolError(
        "invalid_request",
        `Parameter 'new_datetime' is not a valid calendar date/time ('${trimmed}').`
      );
    }
    const normalizedIso = `${String(year)}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+05:30`;
    return {
      normalizedIso,
      epochMs: parseIsoTimestampMs(normalizedIso)
    };
  }

  const offsetMatch = OFFSET_ISO_DATETIME_RE.exec(trimmed);
  if (offsetMatch !== null) {
    try {
      const epochMs = parseIsoTimestampMs(trimmed);
      const year = Number(offsetMatch[1]);
      const month = Number(offsetMatch[2]);
      const day = Number(offsetMatch[3]);
      const hour = Number(offsetMatch[4]);
      const minute = Number(offsetMatch[5]);
      const second = offsetMatch[6] !== undefined ? Number(offsetMatch[6]) : 0;
      const rawSuffix = offsetMatch[8] ?? "+05:30";
      const suffix = rawSuffix.toUpperCase() === "Z" ? "Z" : rawSuffix;
      const normalizedIso = `${String(year)}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${suffix}`;
      return { normalizedIso, epochMs };
    } catch {
      throw new ToolError(
        "invalid_request",
        `Parameter 'new_datetime' is not a valid ISO-8601 datetime ('${trimmed}').`
      );
    }
  }

  throw new ToolError(
    "invalid_request",
    `Parameter 'new_datetime' must be a valid ISO-8601 datetime such as '2026-12-28T17:30:00+05:30' (received '${trimmed}').`
  );
}

/**
 * Extracts `Asia/Kolkata` calendar components from a UTC epoch timestamp.
 *
 * @param epochMs - UTC epoch milliseconds.
 * @returns Calendar date parts in `Asia/Kolkata`.
 */
export function getKolkataCalendarParts(epochMs: number): KolkataCalendarParts {
  const shifted = new Date(epochMs + KOLKATA_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const yearMonth = `${String(year)}-${pad2(month)}`;
  const dateStr = `${yearMonth}-${pad2(day)}`;
  return { year, month, day, yearMonth, dateStr };
}

function isDateInWinterBreak(parts: KolkataCalendarParts): boolean {
  return (
    (parts.month === 12 && parts.day >= 30) ||
    (parts.month === 1 && parts.day <= 3)
  );
}

/**
 * Determines whether a session interval overlaps Alcovia's Winter Break
 * (`30 December` through `3 January` inclusive in `Asia/Kolkata`, per FAQ `F016`).
 *
 * @param startMs - Proposed session start in UTC epoch milliseconds.
 * @param durationMin - Session duration in minutes.
 * @returns `true` if any portion of the session falls within Winter Break.
 */
export function isSessionInWinterBreak(
  startMs: number,
  durationMin: number
): boolean {
  const startParts = getKolkataCalendarParts(startMs);
  if (isDateInWinterBreak(startParts)) {
    return true;
  }
  const endInclusiveMs = Math.max(startMs, startMs + durationMin * 60_000 - 1);
  const endParts = getKolkataCalendarParts(endInclusiveMs);
  return isDateInWinterBreak(endParts);
}
