import type { DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type Role,
  type SessionRecord,
  type StudentRecord
} from "../types.js";
import { normalizeLookupText } from "../utils/sanitize.js";

const CANONICAL_STUDENT_ID_RE = /^[sS][tT]\d+$/;

/**
 * Verifies the caller's `(caller_id, role)` identity against the dataset and
 * computes the exact set of students they are authorized to view or act for.
 *
 * This is the single source of truth for identity verification across all tools.
 *
 * @param store - Active dataset store.
 * @param callerId - Caller identifier from the request envelope.
 * @param role - Caller role (`"teen"`, `"parent"`, or `"coach"`).
 * @returns Verified {@link AuthenticatedCaller} context.
 */
export function authenticateCaller(
  store: DataStore,
  callerId: string,
  role: Role
): AuthenticatedCaller {
  const normalizedId = callerId.trim().toUpperCase();

  if (role === "teen") {
    const student = store.getStudent(normalizedId);
    if (student === undefined) {
      throw new ToolError(
        "forbidden",
        "Caller identity is not recognized as an enrolled teen."
      );
    }
    return {
      callerId: student.studentId,
      role,
      allowedStudentIds: new Set([student.studentId]),
      orderedStudentIds: [student.studentId]
    };
  }

  if (role === "parent") {
    const parent = store.getParent(normalizedId);
    if (parent === undefined) {
      throw new ToolError(
        "forbidden",
        "Caller identity is not recognized as a registered parent."
      );
    }
    const ordered = [...parent.studentIds].sort((a, b) => a.localeCompare(b));
    return {
      callerId: parent.parentId,
      role,
      allowedStudentIds: new Set(ordered),
      orderedStudentIds: ordered
    };
  }

  const coach = store.getCoach(normalizedId);
  if (coach === undefined) {
    throw new ToolError(
      "forbidden",
      "Caller identity is not recognized as an assigned coach."
    );
  }
  const ordered = [...coach.studentIds].sort((a, b) => a.localeCompare(b));
  return {
    callerId: coach.coachId,
    role,
    allowedStudentIds: new Set(ordered),
    orderedStudentIds: ordered
  };
}

/**
 * Resolves and authorizes `student_id` for any student-scoped tool before resource data is read.
 *
 * - Prevents existence-enumeration oracles by rejecting unauthorized IDs with `forbidden`.
 * - Raises `needs_clarification` if a multi-student caller omits `student_id` or passes an
 *   ambiguous student name (e.g. coach `C02` has two students named `"Aarav"`).
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawStudentId - Raw `args.student_id` value from the request.
 * @returns Authorized {@link StudentRecord}.
 */
export function resolveAuthorizedStudent(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawStudentId: unknown
): StudentRecord {
  if (
    rawStudentId === undefined ||
    rawStudentId === null ||
    (typeof rawStudentId === "string" && rawStudentId.trim().length === 0)
  ) {
    if (caller.orderedStudentIds.length > 1) {
      throw new ToolError(
        "needs_clarification",
        `Caller can act for multiple students (${caller.orderedStudentIds.join(", ")}). Ask the user which student they mean and pass their student_id.`
      );
    }
    throw new ToolError(
      "invalid_request",
      "Parameter 'student_id' is required (e.g. 'ST001')."
    );
  }

  if (typeof rawStudentId !== "string") {
    throw new ToolError(
      "invalid_request",
      "Parameter 'student_id' must be a string."
    );
  }

  const trimmed = rawStudentId.trim();
  if (CANONICAL_STUDENT_ID_RE.test(trimmed)) {
    const canonicalId = trimmed.toUpperCase();
    if (!caller.allowedStudentIds.has(canonicalId)) {
      throw new ToolError(
        "forbidden",
        "Caller is not authorized to access data or take actions for this student."
      );
    }
    const student = store.getStudent(canonicalId);
    if (student === undefined) {
      throw new ToolError(
        "forbidden",
        "Caller is not authorized to access data or take actions for this student."
      );
    }
    return student;
  }

  // Handle cases where a model passed a student name instead of an STxxx ID.
  // Inspect ONLY the caller's own authorized students so cross-tenant student names
  // can never be enumerated via differential error codes.
  const needle = normalizeLookupText(trimmed);
  const authorizedNameMatches = caller.orderedStudentIds
    .map((id) => store.getStudent(id))
    .filter(
      (s): s is StudentRecord =>
        s !== undefined && normalizeLookupText(s.name).includes(needle)
    );

  if (authorizedNameMatches.length > 1) {
    const choices = authorizedNameMatches
      .map((s) => `${s.studentId} (${s.name})`)
      .join(", ");
    throw new ToolError(
      "needs_clarification",
      `Multiple authorized students match '${trimmed}': ${choices}. Clarify which student is intended and pass their exact student_id.`
    );
  }

  throw new ToolError(
    "invalid_request",
    `Parameter 'student_id' must be a canonical student ID such as 'ST001' (received '${trimmed}'). Call list_students first to look up the student_id.`
  );
}

/**
 * Verifies that the authenticated caller is permitted to view or modify a session.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param session - Target session record.
 * @returns Authorized {@link StudentRecord} owning the session.
 */
export function authorizeSessionAccess(
  store: DataStore,
  caller: AuthenticatedCaller,
  session: SessionRecord
): StudentRecord {
  if (!caller.allowedStudentIds.has(session.studentId)) {
    throw new ToolError(
      "forbidden",
      "Caller is not authorized to view or modify this session."
    );
  }
  const student = store.getStudent(session.studentId);
  if (student === undefined) {
    throw new ToolError(
      "forbidden",
      "Caller is not authorized to view or modify this session."
    );
  }
  return student;
}
