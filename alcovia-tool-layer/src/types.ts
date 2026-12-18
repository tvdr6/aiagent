/**
 * Authenticated caller role supplied by the Alcovia application.
 */
export type Role = "teen" | "parent" | "coach";

/**
 * Standardized error codes understood by the assistant model.
 */
export type ErrorCode =
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "needs_clarification";

/**
 * Standard successful tool response envelope.
 */
export interface ToolSuccessResponse<T> {
  readonly ok: true;
  readonly data: T;
}

/**
 * Standard error tool response envelope.
 */
export interface ToolErrorResponse {
  readonly ok: false;
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
  };
}

/**
 * Discriminated union of all tool HTTP responses.
 */
export type ToolResponse<T> = ToolSuccessResponse<T> | ToolErrorResponse;

/**
 * Domain error carrying a spec-compliant {@link ErrorCode} and model-facing message.
 */
export class ToolError extends Error {
  public readonly code: ErrorCode;

  /**
   * Creates a new domain-level tool error.
   *
   * @param code - Error classification code.
   * @param message - Safe, actionable explanation for the calling model.
   */
  public constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}

/**
 * Verified caller context produced by the central authentication guard.
 */
export interface AuthenticatedCaller {
  readonly callerId: string;
  readonly role: Role;
  readonly allowedStudentIds: ReadonlySet<string>;
  readonly orderedStudentIds: readonly string[];
}

export type StudentStatus = "active" | "paused";
export type MilestoneStatus = "done" | "in_progress" | "not_started";
export type SessionRecordStatus = "scheduled" | "completed" | "cancelled";
export type FaqAudience = "all" | "internal";

/**
 * Normalized internal student record (PII excluded from public projection).
 */
export interface StudentRecord {
  readonly studentId: string;
  readonly name: string;
  readonly grade: number;
  readonly coachId: string;
  readonly parentIds: readonly string[];
  readonly status: StudentStatus;
  readonly joinedOn: string;
}

/**
 * Normalized internal parent record.
 */
export interface ParentRecord {
  readonly parentId: string;
  readonly name: string;
  readonly studentIds: readonly string[];
}

/**
 * Normalized internal coach record.
 */
export interface CoachRecord {
  readonly coachId: string;
  readonly name: string;
  readonly studentIds: readonly string[];
}

/**
 * Public student DTO matching `sample_calls.json`.
 */
export interface PublicStudent {
  readonly student_id: string;
  readonly name: string;
  readonly grade: number;
  readonly coach_id: string;
  readonly status: StudentStatus;
}

/**
 * Public roadmap milestone DTO matching `sample_calls.json`.
 */
export interface PublicMilestone {
  readonly milestone_id: string;
  readonly title: string;
  readonly status: MilestoneStatus;
  readonly due_date: string;
}

/**
 * Public roadmap goal DTO matching `sample_calls.json`.
 */
export interface PublicGoal {
  readonly goal_id: string;
  readonly title: string;
  readonly milestones: readonly PublicMilestone[];
}

/**
 * Public student roadmap DTO matching `sample_calls.json`.
 */
export interface PublicRoadmap {
  readonly student_id: string;
  readonly updated_at: string;
  readonly goals: readonly PublicGoal[];
}

/**
 * Mutable internal session record held in the data store.
 */
export interface SessionRecord {
  readonly sessionId: string;
  readonly studentId: string;
  readonly mentorId: string;
  readonly mentorName: string;
  readonly type: string;
  start: string;
  startMs: number;
  readonly durationMin: number;
  status: SessionRecordStatus;
  readonly summaryForFamily: string | null;
}

/**
 * Public session DTO matching `sample_calls.json` (`internal_note` and `mentor_id` stripped).
 */
export interface PublicSession {
  readonly session_id: string;
  readonly student_id: string;
  readonly type: string;
  readonly mentor_name: string;
  readonly start: string;
  readonly duration_min: number;
  readonly status: SessionRecordStatus;
  readonly summary: string | null;
}

/**
 * Normalized internal progress log entry.
 */
export interface ProgressLogRecord {
  readonly logId: string;
  readonly studentId: string;
  readonly date: string;
  readonly text: string;
}

/**
 * Public progress log DTO matching `sample_calls.json`.
 */
export interface PublicProgressEntry {
  readonly log_id: string;
  readonly student_id: string;
  readonly date: string;
  readonly text: string;
}

/**
 * Normalized internal FAQ entry (after deduplicating superseded policy entries).
 */
export interface FaqRecord {
  readonly faqId: string;
  readonly question: string;
  readonly answer: string;
  readonly category: string;
  readonly updatedAt: string;
  readonly audience: FaqAudience;
}

/**
 * Public FAQ search result DTO matching `sample_calls.json`.
 */
export interface PublicFaq {
  readonly faq_id: string;
  readonly question: string;
  readonly answer: string;
  readonly updated_at: string;
}

/**
 * Public coach escalation task DTO matching `sample_calls.json`.
 */
export interface PublicEscalationTask {
  readonly task_id: string;
  readonly student_id: string;
  readonly coach_id: string;
  readonly reason: string;
}

/**
 * Public feedback DTO matching `sample_calls.json`.
 */
export interface PublicFeedbackRecord {
  readonly feedback_id: string;
  readonly student_id: string;
}

/**
 * Audit entry written to `actions_log.jsonl` for every successful mutation.
 */
export interface ActionLogEntry {
  readonly timestamp: string;
  readonly tool: "reschedule_session" | "escalate_to_coach" | "log_feedback";
  readonly caller_id: string;
  readonly role: Role;
  readonly args: Readonly<Record<string, string>>;
  readonly result:
    | { readonly session: PublicSession }
    | { readonly task: PublicEscalationTask }
    | { readonly feedback: PublicFeedbackRecord };
}

/**
 * Strict JSON Schema property definition for `GET /tools`.
 */
export interface JsonSchemaProperty {
  readonly type: "string" | "number" | "integer" | "boolean";
  readonly description: string;
  readonly enum?: readonly string[];
  readonly pattern?: string;
}

/**
 * Strict JSON Schema object definition for tool arguments in `GET /tools`.
 */
export interface JsonSchemaObject {
  readonly type: "object";
  readonly properties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

/**
 * Tool descriptor returned by `GET /tools`.
 */
export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchemaObject;
}
