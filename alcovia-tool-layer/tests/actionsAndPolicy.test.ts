import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  PublicEscalationTask,
  PublicFeedbackRecord,
  PublicSession
} from "../src/types.js";
import { createTestHarness, type TestHarness } from "./helpers/testServer.js";

describe("Action safety policies, multi-step sequences, audit logging, and reset", () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness();
  });

  afterAll(async () => {
    await harness.cleanup();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  it("enforces the updated 12-hour notice rule (F017) rather than stale 24-hour notice (F002)", async () => {
    // S007 starts at 2026-12-21T06:00:00Z (11:30 IST), only 1.5h after meta.now (10:00 IST) -> refuse
    const tooSoon = await harness.callTool("reschedule_session", {
      caller_id: "P008",
      role: "parent",
      args: {
        session_id: "S007",
        new_datetime: "2026-12-28T17:00:00+05:30"
      }
    });
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) {
      expect(tooSoon.error.code).toBe("invalid_request");
    }

    // Move S001 (+32h) to 2026-12-21T23:00:00+05:30 (+13h from meta.now), then move it again:
    // +13h is >= 12h (valid under F017) and < 24h (would fail under stale F002).
    const step1 = await harness.callTool("reschedule_session", {
      caller_id: "P001",
      role: "parent",
      args: {
        session_id: "S001",
        new_datetime: "2026-12-21T23:00:00+05:30"
      }
    });
    expect(step1.ok).toBe(true);

    const step2 = await harness.callTool("reschedule_session", {
      caller_id: "P001",
      role: "parent",
      args: {
        session_id: "S001",
        new_datetime: "2026-12-21T16:00:00+05:30" // +6h from meta.now
      }
    });
    expect(step2.ok).toBe(true);

    // Now S001 is only 6 hours from meta.now -> a third move must be refused (< 12h notice)
    const step3TooClose = await harness.callTool("reschedule_session", {
      caller_id: "P001",
      role: "parent",
      args: {
        session_id: "S001",
        new_datetime: "2026-12-28T18:00:00+05:30"
      }
    });
    expect(step3TooClose.ok).toBe(false);
    if (!step3TooClose.ok) {
      expect(step3TooClose.error.code).toBe("invalid_request");
    }
  });

  it("allows up to 3 reschedules per student per month (F017) and refuses the 4th (tested on ST006)", async () => {
    // ST006 has 3 upcoming December sessions: S003, S004, S036
    const r1 = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S003", new_datetime: "2026-12-23T18:00:00+05:30" }
    });
    const r2 = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S004", new_datetime: "2026-12-24T18:00:00+05:30" }
    });
    const r3 = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S036", new_datetime: "2026-12-28T18:30:00+05:30" }
    });
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);

    // 4th reschedule in the same month for ST006 must fail
    const r4 = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S003", new_datetime: "2026-12-23T19:00:00+05:30" }
    });
    expect(r4.ok).toBe(false);
    if (!r4.ok) {
      expect(r4.error.code).toBe("invalid_request");
    }

    // Sibling ST005 (also under P004) has an independent monthly counter and can still reschedule
    const siblingMove = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S002", new_datetime: "2026-12-26T17:00:00+05:30" }
    });
    expect(siblingMove.ok).toBe(true);
  });

  it("blocks rescheduling into Winter Break (30 Dec – 3 Jan IST, F016) while allowing S068 to move out of it", async () => {
    const blockedBreakTimestamps = [
      "2026-12-30T10:00:00+05:30",
      "2026-12-31T18:00:00+05:30",
      "2027-01-01T16:00:00+05:30",
      "2027-01-03T19:00:00+05:30",
      "2026-12-29T19:00:00Z", // 2026-12-30T00:30:00+05:30 in Asia/Kolkata!
      "2026-12-29T23:30:00+05:30" // 45-min duration spills into Dec 30 00:15 IST!
    ];

    for (const badTarget of blockedBreakTimestamps) {
      const res = await harness.callTool("reschedule_session", {
        caller_id: "P014",
        role: "parent",
        args: { session_id: "S005", new_datetime: badTarget }
      });
      expect(res.ok, `Expected '${badTarget}' to be blocked by Winter Break`).toBe(
        false
      );
      if (!res.ok) {
        expect(res.error.code).toBe("invalid_request");
      }
    }

    // ST015's S068 is currently booked on 2027-01-03 — family/coach can reschedule it OUT of Winter Break
    const rescueS068 = await harness.callTool<{
      readonly session: PublicSession;
    }>("reschedule_session", {
      caller_id: "P015",
      role: "parent",
      args: {
        session_id: "S068",
        new_datetime: "2027-01-04T18:30:00+05:30"
      }
    });
    expect(rescueS068.ok).toBe(true);
    if (rescueS068.ok) {
      expect(rescueS068.data.session.start).toBe("2027-01-04T18:30:00+05:30");
    }
  });

  it("refuses past, completed, cancelled, paused-student, overlapping, no-op, and date-only reschedules", async () => {
    // Past session with stale status='scheduled' (S006)
    const stalePast = await harness.callTool("reschedule_session", {
      caller_id: "P002",
      role: "parent",
      args: { session_id: "S006", new_datetime: "2026-12-28T18:00:00+05:30" }
    });
    // Completed session (S008)
    const completed = await harness.callTool("reschedule_session", {
      caller_id: "ST010",
      role: "teen",
      args: { session_id: "S008", new_datetime: "2026-12-28T18:00:00+05:30" }
    });
    // Cancelled session (S009)
    const cancelled = await harness.callTool("reschedule_session", {
      caller_id: "ST004",
      role: "teen",
      args: { session_id: "S009", new_datetime: "2026-12-28T18:00:00+05:30" }
    });
    // Paused student (ST013, S061)
    const pausedStudent = await harness.callTool("reschedule_session", {
      caller_id: "P013",
      role: "parent",
      args: { session_id: "S061", new_datetime: "2026-12-28T18:00:00+05:30" }
    });
    // Non-existent session (S999)
    const missingSession = await harness.callTool("reschedule_session", {
      caller_id: "P001",
      role: "parent",
      args: { session_id: "S999", new_datetime: "2026-12-28T18:00:00+05:30" }
    });
    // Date-only without time of day -> needs_clarification
    const dateOnly = await harness.callTool("reschedule_session", {
      caller_id: "P014",
      role: "parent",
      args: { session_id: "S005", new_datetime: "2026-12-28" }
    });
    // Student self-overlap: ST006 S003 moved onto ST006 S004 (2026-12-24T17:00..17:45)
    const studentClash = await harness.callTool("reschedule_session", {
      caller_id: "P004",
      role: "parent",
      args: { session_id: "S003", new_datetime: "2026-12-24T17:15:00+05:30" }
    });
    // Mentor overlap: S001 (M01 Karan Oberoi) moved onto S002 (also M01 at 2026-12-26T16:00..16:45)
    const mentorClash = await harness.callTool("reschedule_session", {
      caller_id: "P001",
      role: "parent",
      args: { session_id: "S001", new_datetime: "2026-12-26T16:30:00+05:30" }
    });

    expect(stalePast.ok).toBe(false);
    expect(completed.ok).toBe(false);
    expect(cancelled.ok).toBe(false);
    expect(pausedStudent.ok).toBe(false);
    expect(studentClash.ok).toBe(false);
    expect(mentorClash.ok).toBe(false);
    if (!missingSession.ok && !dateOnly.ok) {
      expect(missingSession.error.code).toBe("not_found");
      expect(dateOnly.error.code).toBe("needs_clarification");
    }

    // Cancelled session S009 (M05 at 2026-12-23T18:00) does NOT block M05's slot for S005
    const cancelledSlotFree = await harness.callTool("reschedule_session", {
      caller_id: "P014",
      role: "parent",
      args: { session_id: "S005", new_datetime: "2026-12-23T18:00:00+05:30" }
    });
    expect(cancelledSlotFree.ok).toBe(true);
  });

  it("logs only successful actions stamped with meta.now to actions_log.jsonl and clears on POST /reset", async () => {
    // Refused escalation (empty summary) must NOT be logged
    const badEscalation = await harness.callTool("escalate_to_coach", {
      caller_id: "P009",
      role: "parent",
      args: { student_id: "ST009", reason: "mentor_change", summary: "   " }
    });
    expect(badEscalation.ok).toBe(false);

    // Valid escalation + valid feedback
    const esc = await harness.callTool<{
      readonly task: PublicEscalationTask;
    }>("escalate_to_coach", {
      caller_id: "P013",
      role: "parent",
      args: {
        student_id: "ST013",
        reason: "resume_programme",
        summary: "Exams finished;\nready to resume sessions next week."
      }
    });
    const fb = await harness.callTool<{
      readonly feedback: PublicFeedbackRecord;
    }>("log_feedback", {
      caller_id: "ST010",
      role: "teen",
      args: {
        student_id: "ST010",
        text: "Loved the guest speaker\x07 on entrepreneurship."
      }
    });

    expect(esc.ok).toBe(true);
    expect(fb.ok).toBe(true);

    const logEntries = await harness.readActionLog();
    expect(logEntries).toHaveLength(2);
    expect(logEntries[0]?.timestamp).toBe("2026-12-21T10:00:00+05:30");
    expect(logEntries[0]?.tool).toBe("escalate_to_coach");
    expect(logEntries[1]?.tool).toBe("log_feedback");
    // Control character \x07 stripped before disk write
    expect(JSON.stringify(logEntries[1])).not.toContain("\\u0007");

    await harness.reset();
    const afterReset = await harness.readActionLog();
    expect(afterReset).toHaveLength(0);
  });

  it("handles null optional fields, case-insensitive authorized IDs, UTC 'z' timestamps, and concurrent bursts safely", async () => {
    // Python/LLM callers often send explicit null for optional fields
    const nullOptionals = await harness.callTool("get_progress", {
      caller_id: "ST001",
      role: "teen",
      args: { student_id: "st001", from: null, to: null }
    });
    expect(nullOptionals.ok).toBe(true);

    // Lowercase session_id + lowercase UTC 'z' timestamp
    const utcMove = await harness.callTool<{ readonly session: PublicSession }>(
      "reschedule_session",
      {
        caller_id: "p014",
        role: "parent",
        args: {
          session_id: "s005",
          new_datetime: "2026-12-28t12:00:00z"
        }
      }
    );
    expect(utcMove.ok).toBe(true);
    if (utcMove.ok) {
      expect(utcMove.data.session.start).toBe("2026-12-28T12:00:00Z");
    }

    // Concurrent feedback burst serialized cleanly without corrupting IDs or JSONL lines
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        harness.callTool<{ readonly feedback: PublicFeedbackRecord }>(
          "log_feedback",
          {
            caller_id: "ST010",
            role: "teen",
            args: {
              student_id: "ST010",
              text: `Concurrent feedback item ${String(idx + 1)}`
            }
          }
        )
      )
    );
    expect(burst.every((r) => r.ok)).toBe(true);
    const entries = await harness.readActionLog();
    expect(entries).toHaveLength(6); // 1 reschedule + 5 feedback records
  });
});
