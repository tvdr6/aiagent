import type { DataStore } from "../store/datastore.js";
import type { AuthenticatedCaller, ToolDescriptor } from "../types.js";
import { executeEscalateToCoach } from "./escalateToCoach.js";
import { executeGetProgress } from "./getProgress.js";
import { executeGetRoadmap } from "./getRoadmap.js";
import { executeListSessions } from "./listSessions.js";
import { executeListStudents } from "./listStudents.js";
import { executeLogFeedback } from "./logFeedback.js";
import { executeRescheduleSession } from "./rescheduleSession.js";
import { executeSearchFaqs } from "./searchFaqs.js";

/**
 * Uniform async execution signature for every registered tool.
 */
export type ToolHandler = (
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
) => Promise<unknown>;

interface RegisteredTool {
  readonly descriptor: ToolDescriptor;
  readonly handler: ToolHandler;
}

const TOOL_REGISTRY: ReadonlyMap<string, RegisteredTool> = new Map<
  string,
  RegisteredTool
>([
  [
    "list_students",
    {
      descriptor: {
        name: "list_students",
        description:
          "Lists the students the authenticated caller is allowed to view or act for (themselves for a teen, linked children for a parent, or assigned students for a coach). " +
          "WHEN TO CALL: Call this FIRST whenever you do not yet know the exact canonical student_id (e.g. 'ST001'), when the caller has multiple students (siblings or a coach cohort), or when the user refers to a student by name (such as 'Aarav'). " +
          "NOTE: If multiple students match a name filter, ask the user to clarify which student they mean before calling other tools. Each returned student includes status ('active' or 'paused'). " +
          "ERRORS: 'forbidden' means the caller identity is invalid (stop and report access denied); 'invalid_request' means 'name' had an invalid type.",
        parameters: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description:
                "Optional case-insensitive name or partial name to filter authorized students (e.g. 'Aarav' or 'Verma'). Omit to list all students the caller can act for."
            }
          },
          required: [],
          additionalProperties: false
        }
      },
      handler: async (store, caller, rawArgs) =>
        Promise.resolve(executeListStudents(store, caller, rawArgs))
    }
  ],
  [
    "get_roadmap",
    {
      descriptor: {
        name: "get_roadmap",
        description:
          "Returns a student's personal roadmap containing their goals, milestones, milestone statuses ('done', 'in_progress', 'not_started'), due dates, and the roadmap's 'updated_at' snapshot date. " +
          "WHEN TO CALL: Use when answering questions about a student's yearly goals, milestones, due dates, or what is left on their roadmap. " +
          "IMPORTANT: 'updated_at' shows when the roadmap sheet was last updated; also call 'get_progress' with 'from' set to 'updated_at' to check for newer coach progress notes that may report recent milestone changes. " +
          "ERRORS: 'forbidden' means the caller cannot view this student (do not guess other IDs); 'not_found' means no roadmap has been created yet for this student (e.g. newly onboarded—tell the user clearly rather than guessing); 'needs_clarification' means multiple students apply so ask the user which student they mean.",
        parameters: {
          type: "object",
          properties: {
            student_id: {
              type: "string",
              pattern: "^ST[0-9]+$",
              description:
                "Canonical student ID (e.g. 'ST001'). Call 'list_students' first if you only have a student's name."
            }
          },
          required: ["student_id"],
          additionalProperties: false
        }
      },
      handler: async (store, caller, rawArgs) =>
        Promise.resolve(executeGetRoadmap(store, caller, rawArgs))
    }
  ],
  [
    "list_sessions",
    {
      descriptor: {
        name: "list_sessions",
        description:
          "Returns a student's mentor sessions sorted chronologically (earliest start time first), with session_id, mentor_name, ISO-8601 start timestamp, duration_min, status ('scheduled', 'completed', 'cancelled'), and family summary. " +
          "WHEN TO CALL: Use to answer 'when is my next session?', review past session summaries, or look up the 'session_id' needed before calling 'reschedule_session'. " +
          "FILTERING: Pass status='upcoming' for future scheduled sessions only (cancelled and already-elapsed sessions are excluded), status='past' for sessions whose start time has already passed, or omit 'status' to retrieve all sessions including cancelled ones. " +
          "ERRORS: 'forbidden' if caller is not authorized for student_id; 'needs_clarification' if student_id is ambiguous/omitted for a multi-student caller; 'invalid_request' if status is not 'upcoming' or 'past'.",
        parameters: {
          type: "object",
          properties: {
            student_id: {
              type: "string",
              pattern: "^ST[0-9]+$",
              description:
                "Canonical student ID (e.g. 'ST001'). Call 'list_students' first if unknown."
            },
            status: {
              type: "string",
              enum: ["upcoming", "past"],
              description:
                "Optional temporal filter: 'upcoming' (future scheduled sessions) or 'past' (sessions up to current time). Omit to return all sessions including cancelled ones."
            }
          },
          required: ["student_id"],
          additionalProperties: false
        }
      },
      handler: async (store, caller, rawArgs) =>
        Promise.resolve(executeListSessions(store, caller, rawArgs))
    }
  ],
  [
    "get_progress",
    {
      descriptor: {
        name: "get_progress",
        description:
          "Returns dated coach progress log entries for a student sorted earliest-first, optionally bounded by an inclusive [from, to] date range. " +
          "WHEN TO CALL: Use to check recent weekly check-in updates, missed tasks, submissions, or to verify updates logged after a roadmap's 'updated_at' date. An empty 'entries' array means no progress logs exist in that date range. " +
          "ERRORS: 'forbidden' if caller cannot view student_id; 'needs_clarification' if student_id is omitted/ambiguous for a multi-student caller; 'invalid_request' if 'from'/'to' are not valid YYYY-MM-DD calendar dates or if from > to.",
        parameters: {
          type: "object",
          properties: {
            student_id: {
              type: "string",
              pattern: "^ST[0-9]+$",
              description:
                "Canonical student ID (e.g. 'ST012'). Call 'list_students' first if unknown."
            },
            from: {
              type: "string",
              pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
              description:
                "Optional inclusive start date in ISO YYYY-MM-DD format (e.g. '2026-11-01')."
            },
            to: {
              type: "string",
              pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
              description:
                "Optional inclusive end date in ISO YYYY-MM-DD format (e.g. '2026-12-21')."
            }
          },
          required: ["student_id"],
          additionalProperties: false
        }
      },
      handler: async (store, caller, rawArgs) =>
        Promise.resolve(executeGetProgress(store, caller, rawArgs))
    }
  ],
  [
    "search_faqs",
    {
      descriptor: {
        name: "search_faqs",
        description:
          "Searches Alcovia's official up-to-date programme FAQs (covering session duration, rescheduling rules, missed sessions, winter break, mentor changes, pausing, refunds, payments, sibling discounts, workshops, support hours, certificates, university applications, and—for coaches only—internal retention/SLA policies). " +
          "WHEN TO CALL: Always call this before answering any programme policy or operational question rather than relying on prior knowledge. " +
          "INTERPRETING RESULTS: Results are ranked most-relevant first with outdated policies removed. If 'results' is empty, the FAQ dataset does not support an answer—tell the user clearly and offer 'escalate_to_coach' rather than guessing. " +
          "ERRORS: 'forbidden' if caller identity is invalid; 'invalid_request' if 'query' is empty.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description:
                "Focused natural-language question or keywords describing the policy topic (e.g. 'how long is a mentor session' or 'winter break dates')."
            }
          },
          required: ["query"],
          additionalProperties: false
        }
      },
      handler: async (store, caller, rawArgs) =>
        Promise.resolve(executeSearchFaqs(store, caller, rawArgs))
    }
  ],
  [
    "reschedule_session",
    {
      descriptor: {
        name: "reschedule_session",
        description:
          "Moves an upcoming scheduled session to a new date and time. THIS IS A REAL ACTION that modifies the student's schedule. " +
          "WHEN TO CALL: Only when the caller explicitly asks to move/reschedule a specific upcoming session and has provided both the target date and exact time of day. Call 'list_sessions' (status='upcoming') first if you need to identify the 'session_id'. " +
          "ENFORCED RULES: (1) Student must be 'active' (not 'paused'); (2) Session must be future and 'scheduled' (not 'completed' or 'cancelled'); (3) At least 12 hours' notice is required before the session's current start time; (4) Maximum 3 reschedules per student per calendar month; (5) Cannot reschedule into Winter Break (30 December to 3 January inclusive, Asia/Kolkata); (6) 'new_datetime' must be in the future and must not overlap another scheduled session for the same student or mentor. " +
          "ERRORS: 'forbidden' if caller cannot act for the session's student; 'not_found' if session_id does not exist; 'needs_clarification' if only a date without a time of day was given (ask the user for a specific time); 'invalid_request' if any scheduling policy or format rule is violated (explain the exact reason in error.message to the user).",
        parameters: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              pattern: "^S[0-9]+$",
              description:
                "Canonical session ID to move (e.g. 'S005'), obtained from 'list_sessions'."
            },
            new_datetime: {
              type: "string",
              description:
                "New session start timestamp as a full ISO-8601 datetime with timezone offset, e.g. '2026-12-28T17:30:00+05:30'. Do not pass a date without a time."
            }
          },
          required: ["session_id", "new_datetime"],
          additionalProperties: false
        }
      },
      handler: executeRescheduleSession
    }
  ],
  [
    "escalate_to_coach",
    {
      descriptor: {
        name: "escalate_to_coach",
        description:
          "Creates an actionable follow-up task for the student's assigned guidance coach. THIS IS A REAL ACTION logged for operations. " +
          "WHEN TO CALL: Use when a request requires human coach intervention that automated tools cannot perform—such as changing a mentor, pausing or resuming the programme, resolving repeated schedule conflicts, urgent student wellbeing concerns, billing/refund exceptions, or rescheduling requests blocked by the 12-hour notice or 3/month limit. " +
          "ERRORS: 'forbidden' if caller is not authorized for student_id; 'needs_clarification' if student_id is omitted/ambiguous for a multi-student caller; 'invalid_request' if reason or summary is empty.",
        parameters: {
          type: "object",
          properties: {
            student_id: {
              type: "string",
              pattern: "^ST[0-9]+$",
              description:
                "Canonical student ID (e.g. 'ST009'). Call 'list_students' first if unknown."
            },
            reason: {
              type: "string",
              description:
                "Concise category tag for the escalation (e.g. 'mentor_change', 'pause_request', 'schedule_conflict', 'billing_query', 'support_request')."
            },
            summary: {
              type: "string",
              description:
                "Clear, factual summary of the user's request and any preferences or constraints the coach needs to act on."
            }
          },
          required: ["student_id", "reason", "summary"],
          additionalProperties: false
        }
      },
      handler: executeEscalateToCoach
    }
  ],
  [
    "log_feedback",
    {
      descriptor: {
        name: "log_feedback",
        description:
          "Records general programme, workshop, mentor, or app feedback or a complaint for an authorized student. THIS IS A REAL ACTION logged for the programme team. " +
          "WHEN TO CALL: Use when a teen, parent, or coach shares feedback or a complaint they want recorded (e.g. workshop pacing, session experience). If they also need active coach intervention (such as changing a mentor), call 'escalate_to_coach' as well or instead. " +
          "ERRORS: 'forbidden' if caller cannot act for student_id; 'needs_clarification' if student_id is omitted/ambiguous for a multi-student caller; 'invalid_request' if text is empty.",
        parameters: {
          type: "object",
          properties: {
            student_id: {
              type: "string",
              pattern: "^ST[0-9]+$",
              description:
                "Canonical student ID (e.g. 'ST010'). Call 'list_students' first if unknown."
            },
            text: {
              type: "string",
              description:
                "Verbatim or faithfully summarized feedback or complaint text from the user (non-empty)."
            }
          },
          required: ["student_id", "text"],
          additionalProperties: false
        }
      },
      handler: executeLogFeedback
    }
  ]
]);

/**
 * Returns the ordered list of tool descriptors for `GET /tools`.
 *
 * @returns Array of {@link ToolDescriptor} entries with LLM-ready descriptions and JSON Schemas.
 */
export function listToolDescriptors(): readonly ToolDescriptor[] {
  return [...TOOL_REGISTRY.values()].map((entry) => entry.descriptor);
}

/**
 * Looks up a registered tool handler by tool name.
 *
 * @param toolName - URL segment from `POST /tools/<tool_name>`.
 * @returns Matching {@link ToolHandler} or `undefined` if unknown.
 */
export function getToolHandler(toolName: string): ToolHandler | undefined {
  return TOOL_REGISTRY.get(toolName)?.handler;
}
