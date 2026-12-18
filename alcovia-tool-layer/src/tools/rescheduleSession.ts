import { authorizeSessionAccess } from "../auth/guard.js";
import { rescheduleSessionArgsSchema } from "../schemas.js";
import { toPublicSession, type DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicSession
} from "../types.js";
import {
  getKolkataCalendarParts,
  isSessionInWinterBreak,
  parseRescheduleDatetime
} from "../utils/time.js";

/** Minimum notice before a scheduled session start required by FAQ `F017` (12 hours). */
const MIN_RESCHEDULE_NOTICE_MS = 12 * 60 * 60 * 1000;

/** Maximum reschedules allowed per student per calendar month by FAQ `F017`. */
const MAX_MONTHLY_RESCHEDULES = 3;

/**
 * Response payload shape for `reschedule_session`.
 */
export interface RescheduleSessionData {
  readonly session: PublicSession;
}

/**
 * Reschedules an upcoming scheduled session to a new ISO-8601 datetime while enforcing:
 * 1. Session existence (`not_found`) and student ownership (`forbidden`).
 * 2. Active student status (paused students cannot reschedule).
 * 3. Session must be `scheduled` and strictly in the future (`startMs > nowMs`).
 * 4. At least 12 hours' notice before the current session start time (FAQ `F017`).
 * 5. Valid future `new_datetime` (`needs_clarification` if date-only without time).
 * 6. Not during Winter Break: 30 December – 3 January inclusive in `Asia/Kolkata` (FAQ `F016`).
 * 7. Maximum 3 reschedules per student per calendar month (FAQ `F017`).
 * 8. No overlapping `scheduled` session for the same student or mentor.
 *
 * Persists the mutation in memory and appends an audit record to `actions_log.jsonl`.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Updated {@link PublicSession} wrapped in `{ session }`.
 */
export async function executeRescheduleSession(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): Promise<RescheduleSessionData> {
  // Enforce session authorization before validating other arguments whenever
  // session_id resolves to a known session, matching student-scoped tools.
  const rawSessionId = rawArgs["session_id"];
  if (typeof rawSessionId === "string" && rawSessionId.trim().length > 0) {
    const precheckSession = store.getSession(rawSessionId.trim().toUpperCase());
    if (precheckSession !== undefined) {
      authorizeSessionAccess(store, caller, precheckSession);
    }
  }

  const parsed = rescheduleSessionArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ??
      "Invalid arguments for reschedule_session.";
    throw new ToolError("invalid_request", issue);
  }

  const sessionId = parsed.data.session_id.trim().toUpperCase();
  if (sessionId.length === 0) {
    throw new ToolError("invalid_request", "Parameter 'session_id' is required.");
  }

  const session = store.getSession(sessionId);
  if (session === undefined) {
    throw new ToolError("not_found", `Session '${sessionId}' was not found.`);
  }

  const student = authorizeSessionAccess(store, caller, session);

  if (student.status !== "active") {
    throw new ToolError(
      "invalid_request",
      `Cannot reschedule sessions while student ${student.studentId}'s programme is ${student.status}.`
    );
  }

  const nowMs = store.getNowMs();

  if (session.status === "cancelled") {
    throw new ToolError(
      "invalid_request",
      `Session ${session.sessionId} has been cancelled and cannot be rescheduled.`
    );
  }

  if (session.status !== "scheduled" || session.startMs <= nowMs) {
    throw new ToolError(
      "invalid_request",
      `Session ${session.sessionId} has already occurred and cannot be rescheduled.`
    );
  }

  if (session.startMs - nowMs < MIN_RESCHEDULE_NOTICE_MS) {
    throw new ToolError(
      "invalid_request",
      `Session ${session.sessionId} starts within 12 hours and cannot be rescheduled (at least 12 hours' notice is required).`
    );
  }

  const target = parseRescheduleDatetime(parsed.data.new_datetime);

  if (target.epochMs <= nowMs) {
    throw new ToolError(
      "invalid_request",
      "The requested 'new_datetime' must be in the future."
    );
  }

  if (target.epochMs === session.startMs) {
    throw new ToolError(
      "invalid_request",
      `Session ${session.sessionId} is already scheduled at ${session.start}.`
    );
  }

  if (isSessionInWinterBreak(target.epochMs, session.durationMin)) {
    throw new ToolError(
      "invalid_request",
      "Sessions cannot be scheduled during the winter break (30 December to 3 January)."
    );
  }

  const currentMonth = getKolkataCalendarParts(nowMs).yearMonth;
  const usedReschedules = store.getMonthlyRescheduleCount(
    student.studentId,
    currentMonth
  );
  if (usedReschedules >= MAX_MONTHLY_RESCHEDULES) {
    throw new ToolError(
      "invalid_request",
      `Student ${student.studentId} has already reached the limit of ${String(MAX_MONTHLY_RESCHEDULES)} reschedules this month.`
    );
  }

  const proposedStart = target.epochMs;
  const proposedEnd = proposedStart + session.durationMin * 60_000;

  for (const other of store.getAllSessions()) {
    if (
      other.sessionId === session.sessionId ||
      other.status !== "scheduled" ||
      other.startMs <= nowMs
    ) {
      continue;
    }
    const otherStart = other.startMs;
    const otherEnd = otherStart + other.durationMin * 60_000;
    if (proposedStart < otherEnd && otherStart < proposedEnd) {
      if (other.studentId === session.studentId) {
        throw new ToolError(
          "invalid_request",
          `Student ${student.studentId} already has another scheduled session (${other.sessionId}) overlapping that time.`
        );
      }
      if (other.mentorId === session.mentorId) {
        throw new ToolError(
          "invalid_request",
          `Mentor ${session.mentorName} is unavailable during that time slot due to an overlapping session.`
        );
      }
    }
  }

  // Apply mutation synchronously prior to awaiting disk append
  session.start = target.normalizedIso;
  session.startMs = target.epochMs;
  store.incrementMonthlyRescheduleCount(student.studentId, currentMonth);

  const publicSession = toPublicSession(session);

  await store.appendActionLog({
    timestamp: store.getNowIso(),
    tool: "reschedule_session",
    caller_id: caller.callerId,
    role: caller.role,
    args: {
      session_id: session.sessionId,
      new_datetime: target.normalizedIso
    },
    result: { session: publicSession }
  });

  return { session: publicSession };
}
