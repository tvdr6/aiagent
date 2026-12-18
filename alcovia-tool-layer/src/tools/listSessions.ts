import { resolveAuthorizedStudent } from "../auth/guard.js";
import { listSessionsArgsSchema } from "../schemas.js";
import { toPublicSession, type DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicSession
} from "../types.js";

/**
 * Response payload shape for `list_sessions`.
 */
export interface ListSessionsData {
  readonly sessions: readonly PublicSession[];
}

/**
 * Lists sessions for an authorized student, sorted earliest-first by actual UTC epoch timestamp.
 *
 * - `upcoming`: `startMs > nowMs` AND `status === "scheduled"` (excludes past sessions with stale
 *   `"scheduled"` status like `S006`, and excludes `"cancelled"` sessions like `S009`).
 * - `past`: `startMs <= nowMs` AND `status !== "cancelled"`.
 * - omitted: returns all sessions for the student (past, upcoming, and cancelled).
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Sorted list of PII/internal-note-stripped {@link PublicSession} records.
 */
export function executeListSessions(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): ListSessionsData {
  const student = resolveAuthorizedStudent(
    store,
    caller,
    rawArgs["student_id"]
  );

  const parsed = listSessionsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ??
      "Invalid arguments for list_sessions. Allowed status values are 'upcoming' or 'past'.";
    throw new ToolError("invalid_request", issue);
  }

  const nowMs = store.getNowMs();
  const filterStatus = parsed.data.status ?? undefined;

  const sessions = store
    .getAllSessions()
    .filter((s) => {
      if (s.studentId !== student.studentId) {
        return false;
      }
      if (filterStatus === "upcoming") {
        return s.startMs > nowMs && s.status === "scheduled";
      }
      if (filterStatus === "past") {
        return s.startMs <= nowMs && s.status !== "cancelled";
      }
      return true;
    })
    .sort((a, b) => {
      if (a.startMs !== b.startMs) {
        return a.startMs - b.startMs;
      }
      return a.sessionId.localeCompare(b.sessionId);
    })
    .map((s) => toPublicSession(s));

  return { sessions };
}
