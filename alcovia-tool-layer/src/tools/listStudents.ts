import { listStudentsArgsSchema } from "../schemas.js";
import { toPublicStudent, type DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicStudent,
  type StudentRecord
} from "../types.js";
import { normalizeLookupText } from "../utils/sanitize.js";

/**
 * Response payload shape for `list_students`.
 */
export interface ListStudentsData {
  readonly students: readonly PublicStudent[];
}

/**
 * Returns the PII-stripped list of students the authenticated caller is permitted to act for,
 * optionally filtered by case-insensitive, whitespace-normalized name substring.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Filtered array of {@link PublicStudent} records.
 */
export function executeListStudents(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): ListStudentsData {
  const parsed = listStudentsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? "Invalid arguments for list_students.";
    throw new ToolError("invalid_request", issue);
  }

  const needle =
    parsed.data.name !== undefined && parsed.data.name !== null
      ? normalizeLookupText(parsed.data.name)
      : "";

  const matched = caller.orderedStudentIds
    .map((id) => store.getStudent(id))
    .filter((s): s is StudentRecord => {
      if (s === undefined) {
        return false;
      }
      if (needle.length === 0) {
        return true;
      }
      return normalizeLookupText(s.name).includes(needle);
    })
    .map((s) => toPublicStudent(s));

  return { students: matched };
}
