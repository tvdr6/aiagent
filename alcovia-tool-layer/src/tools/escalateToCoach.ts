import { resolveAuthorizedStudent } from "../auth/guard.js";
import { escalateToCoachArgsSchema } from "../schemas.js";
import type { DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicEscalationTask
} from "../types.js";
import { sanitizeUserText } from "../utils/sanitize.js";

/**
 * Response payload shape for `escalate_to_coach`.
 */
export interface EscalateToCoachData {
  readonly task: PublicEscalationTask;
}

/**
 * Creates an escalation task for an authorized student's assigned guidance coach
 * and records the action in `actions_log.jsonl`.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Created {@link PublicEscalationTask} wrapped in `{ task }`.
 */
export async function executeEscalateToCoach(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): Promise<EscalateToCoachData> {
  const student = resolveAuthorizedStudent(
    store,
    caller,
    rawArgs["student_id"]
  );

  const parsed = escalateToCoachArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ??
      "Invalid arguments for escalate_to_coach.";
    throw new ToolError("invalid_request", issue);
  }

  const reason = sanitizeUserText(parsed.data.reason);
  if (reason.length === 0) {
    throw new ToolError(
      "invalid_request",
      "Parameter 'reason' must be a non-empty string (e.g. 'mentor_change', 'pause_request', 'schedule_conflict')."
    );
  }

  const summary = sanitizeUserText(parsed.data.summary);
  if (summary.length === 0) {
    throw new ToolError(
      "invalid_request",
      "Parameter 'summary' must be a non-empty description of what the coach needs to handle."
    );
  }

  const task: PublicEscalationTask = {
    task_id: store.nextTaskId(),
    student_id: student.studentId,
    coach_id: student.coachId,
    reason
  };

  await store.appendActionLog({
    timestamp: store.getNowIso(),
    tool: "escalate_to_coach",
    caller_id: caller.callerId,
    role: caller.role,
    args: {
      student_id: student.studentId,
      reason,
      summary
    },
    result: { task }
  });

  return { task };
}
