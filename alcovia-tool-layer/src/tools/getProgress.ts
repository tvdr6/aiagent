import { resolveAuthorizedStudent } from "../auth/guard.js";
import { getProgressArgsSchema } from "../schemas.js";
import { toPublicProgressEntry, type DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicProgressEntry
} from "../types.js";
import { parseStrictDateArg } from "../utils/time.js";

/**
 * Response payload shape for `get_progress`.
 */
export interface GetProgressData {
  readonly entries: readonly PublicProgressEntry[];
}

/**
 * Returns dated coach progress entries for an authorized student within an optional
 * inclusive `[from, to]` ISO date range (`YYYY-MM-DD`), sorted earliest-first.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Sorted array of {@link PublicProgressEntry} records.
 */
export function executeGetProgress(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): GetProgressData {
  const student = resolveAuthorizedStudent(
    store,
    caller,
    rawArgs["student_id"]
  );

  const parsed = getProgressArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ?? "Invalid arguments for get_progress.";
    throw new ToolError("invalid_request", issue);
  }

  const fromDate =
    parsed.data.from !== undefined && parsed.data.from !== null
      ? parseStrictDateArg(parsed.data.from, "from")
      : undefined;
  const toDate =
    parsed.data.to !== undefined && parsed.data.to !== null
      ? parseStrictDateArg(parsed.data.to, "to")
      : undefined;

  if (fromDate !== undefined && toDate !== undefined && fromDate > toDate) {
    throw new ToolError(
      "invalid_request",
      `Invalid date range: 'from' (${fromDate}) must be on or before 'to' (${toDate}).`
    );
  }

  const entries = store
    .getProgressLogsForStudent(student.studentId)
    .filter((entry) => {
      if (fromDate !== undefined && entry.date < fromDate) {
        return false;
      }
      if (toDate !== undefined && entry.date > toDate) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) {
        return a.date.localeCompare(b.date);
      }
      return a.logId.localeCompare(b.logId);
    })
    .map((entry) => toPublicProgressEntry(entry));

  return { entries };
}
