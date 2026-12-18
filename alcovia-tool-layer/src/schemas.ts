import { z } from "zod";

/**
 * Zod schemas for raw dataset files in `data/`.
 */
export const rawMetaSchema = z.object({
  now: z.string().min(1),
  timezone: z.string().min(1),
  note: z.string().optional()
});

export const rawStudentSchema = z.object({
  student_id: z.string().min(1),
  name: z.string().min(1),
  grade: z.number().int().min(1).max(12),
  coach_id: z.string().min(1),
  parent_ids: z.array(z.string().min(1)),
  status: z.enum(["active", "paused"]),
  joined_on: z.string().min(1),
  phone: z.string().optional()
});

export const rawParentSchema = z.object({
  parent_id: z.string().min(1),
  name: z.string().min(1),
  student_ids: z.array(z.string().min(1)),
  phone: z.string().optional(),
  email: z.string().optional()
});

export const rawCoachSchema = z.object({
  coach_id: z.string().min(1),
  name: z.string().min(1),
  email: z.string().optional(),
  student_ids: z.array(z.string().min(1))
});

export const rawMilestoneSchema = z.object({
  milestone_id: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(["done", "in_progress", "not_started"]),
  due_date: z.string().min(1)
});

export const rawGoalSchema = z.object({
  goal_id: z.string().min(1),
  title: z.string().min(1),
  milestones: z.array(rawMilestoneSchema)
});

export const rawRoadmapSchema = z.object({
  student_id: z.string().min(1),
  updated_at: z.string().min(1),
  goals: z.array(rawGoalSchema)
});

export const rawSessionSchema = z.object({
  session_id: z.string().min(1),
  student_id: z.string().min(1),
  mentor_id: z.string().min(1),
  mentor_name: z.string().min(1),
  type: z.string().min(1),
  start: z.string().min(1),
  duration_min: z.number().int().positive(),
  status: z.enum(["scheduled", "completed", "cancelled"]),
  internal_note: z.string().nullable().optional(),
  summary_for_family: z.string().nullable().optional()
});

export const rawProgressLogSchema = z.object({
  log_id: z.string().min(1),
  student_id: z.string().min(1),
  date: z.string().min(1),
  text: z.string().min(1),
  logged_by: z.string().optional()
});

export const rawFaqSchema = z.object({
  faq_id: z.string().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
  category: z.string().min(1),
  updated_at: z.string().min(1),
  audience: z.enum(["all", "internal"])
});

/**
 * Zod schema for the incoming `POST /tools/<tool_name>` HTTP request envelope.
 */
export const toolRequestEnvelopeSchema = z
  .object({
    caller_id: z.string().trim().min(1, "caller_id is required"),
    role: z.enum(["teen", "parent", "coach"], {
      errorMap: () => ({
        message: "role must be one of 'teen', 'parent', or 'coach'"
      })
    }),
    args: z
      .record(z.string(), z.unknown())
      .nullish()
      .transform((val) => val ?? {})
  })
  .strict();

/**
 * Zod schemas for each of the 8 tool `args` payloads.
 */
export const listStudentsArgsSchema = z
  .object({
    name: z.string().nullish()
  })
  .strict();

export const getRoadmapArgsSchema = z
  .object({
    student_id: z.string()
  })
  .strict();

export const listSessionsArgsSchema = z
  .object({
    student_id: z.string(),
    status: z.enum(["upcoming", "past"]).nullish()
  })
  .strict();

export const getProgressArgsSchema = z
  .object({
    student_id: z.string(),
    from: z.string().nullish(),
    to: z.string().nullish()
  })
  .strict();

export const searchFaqsArgsSchema = z
  .object({
    query: z.string()
  })
  .strict();

export const rescheduleSessionArgsSchema = z
  .object({
    session_id: z.string(),
    new_datetime: z.string()
  })
  .strict();

export const escalateToCoachArgsSchema = z
  .object({
    student_id: z.string(),
    reason: z.string().max(200, "reason must be at most 200 characters"),
    summary: z.string().max(4000, "summary must be at most 4000 characters")
  })
  .strict();

export const logFeedbackArgsSchema = z
  .object({
    student_id: z.string(),
    text: z.string().max(5000, "text must be at most 5000 characters")
  })
  .strict();
