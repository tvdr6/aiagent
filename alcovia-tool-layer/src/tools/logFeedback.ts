import { resolveAuthorizedStudent } from "../auth/guard.js";
import { logFeedbackArgsSchema } from "../schemas.js";
import type { DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicFeedbackRecord
} from "../types.js";
import { sanitizeUserText } from "../utils/sanitize.js";

/**
 * Response payload shape for `log_feedback`.
 */
export interface LogFeedbackData {
  readonly feedback: PublicFeedbackRecord;
}

/**
 * Records sanitized feedback or a complaint associated with an authorized student
 * and appends an entry to `actions_log.jsonl`.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Created {@link PublicFeedbackRecord} wrapped in `{ feedback }`.
 */
export async function executeLogFeedback(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): Promise<LogFeedbackData> {
  const student = resolveAuthorizedStudent(
    store,
    caller,
    rawArgs["student_id"]
  );

  const parsed = logFeedbackArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ?? "Invalid arguments for log_feedback.";
    throw new ToolError("invalid_request", issue);
  }

  const text = sanitizeUserText(parsed.data.text);
  if (text.length === 0) {
    throw new ToolError(
      "invalid_request",
      "Parameter 'text' must be a non-empty feedback message."
    );
  }

  const feedback: PublicFeedbackRecord = {
    feedback_id: store.nextFeedbackId(),
    student_id: student.studentId
  };

  await store.appendActionLog({
    timestamp: store.getNowIso(),
    tool: "log_feedback",
    caller_id: caller.callerId,
    role: caller.role,
    args: {
      student_id: student.studentId,
      text
    },
    result: { feedback }
  });

  return { feedback };
}
