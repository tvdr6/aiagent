import { resolveAuthorizedStudent } from "../auth/guard.js";
import { getRoadmapArgsSchema } from "../schemas.js";
import type { DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type PublicRoadmap
} from "../types.js";

/**
 * Returns the structured personal roadmap (goals and milestones) for an authorized student.
 * Raises `not_found` rather than fabricating empty goals if no roadmap exists yet (e.g. `ST015`).
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Student's {@link PublicRoadmap}.
 */
export function executeGetRoadmap(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): PublicRoadmap {
  const student = resolveAuthorizedStudent(
    store,
    caller,
    rawArgs["student_id"]
  );

  const parsed = getRoadmapArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ?? "Invalid arguments for get_roadmap.";
    throw new ToolError("invalid_request", issue);
  }

  const roadmap = store.getRoadmap(student.studentId);
  if (roadmap === undefined) {
    throw new ToolError(
      "not_found",
      `No roadmap has been created yet for student ${student.studentId}.`
    );
  }

  return roadmap;
}
