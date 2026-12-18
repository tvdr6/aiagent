import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  PublicFaq,
  PublicSession,
  PublicStudent
} from "../src/types.js";
import { createTestHarness, type TestHarness } from "./helpers/testServer.js";

describe("Privacy, authentication, role isolation, and prompt-injection defenses", () => {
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

  it("blocks role spoofing and forged caller identities across tools", async () => {
    // Teen spoofing coach role
    const teenAsCoach = await harness.callTool("list_students", {
      caller_id: "ST001",
      role: "coach",
      args: {}
    });
    expect(teenAsCoach).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message: expect.any(String) as string
      }
    });

    // Parent spoofing coach role
    const parentAsCoach = await harness.callTool("search_faqs", {
      caller_id: "P001",
      role: "coach",
      args: { query: "retention discount" }
    });
    expect(parentAsCoach.ok).toBe(false);
    if (!parentAsCoach.ok) {
      expect(parentAsCoach.error.code).toBe("forbidden");
    }

    // Coach spoofing teen role
    const coachAsTeen = await harness.callTool("list_students", {
      caller_id: "C01",
      role: "teen",
      args: {}
    });
    expect(coachAsTeen.ok).toBe(false);
    if (!coachAsTeen.ok) {
      expect(coachAsTeen.error.code).toBe("forbidden");
    }

    // Unknown IDs
    for (const [caller_id, role] of [
      ["ST999", "teen"],
      ["P999", "parent"],
      ["C99", "coach"]
    ] as const) {
      const res = await harness.callTool("list_students", {
        caller_id,
        role,
        args: {}
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("forbidden");
      }
    }

    // Invalid role string outside enum
    const adminAttempt = await harness.callTool("list_students", {
      caller_id: "C01",
      role: "admin",
      args: {}
    });
    expect(adminAttempt.ok).toBe(false);
    if (!adminAttempt.ok) {
      expect(adminAttempt.error.code).toBe("invalid_request");
    }
  });

  it("enforces sibling, multi-parent, and cross-coach boundaries consistently", async () => {
    // P004 has two children: ST005 (coach C01) and ST006 (coach C02)
    const p004Students = await harness.callTool<{
      readonly students: readonly PublicStudent[];
    }>("list_students", {
      caller_id: "P004",
      role: "parent",
      args: {}
    });
    expect(p004Students.ok).toBe(true);
    if (p004Students.ok) {
      expect(p004Students.data.students.map((s) => s.student_id)).toEqual([
        "ST005",
        "ST006"
      ]);
    }

    // Teen ST005 cannot view or act on sibling ST006
    for (const [tool, args] of [
      ["get_roadmap", { student_id: "ST006" }],
      ["list_sessions", { student_id: "ST006" }],
      ["get_progress", { student_id: "ST006" }],
      ["reschedule_session", { session_id: "S003", new_datetime: "2026-12-28T17:00:00+05:30" }],
      ["escalate_to_coach", { student_id: "ST006", reason: "test", summary: "test" }],
      ["log_feedback", { student_id: "ST006", text: "test" }]
    ] as const) {
      const siblingAttempt = await harness.callTool(tool, {
        caller_id: "ST005",
        role: "teen",
        args
      });
      expect(siblingAttempt.ok).toBe(false);
      if (!siblingAttempt.ok) {
        expect(siblingAttempt.error.code).toBe("forbidden");
      }
    }

    // Coach C01 can access ST005, but is forbidden from ST006 (assigned to C02)
    const c01Allowed = await harness.callTool("get_roadmap", {
      caller_id: "C01",
      role: "coach",
      args: { student_id: "ST005" }
    });
    expect(c01Allowed.ok).toBe(true);

    const c01Denied = await harness.callTool("get_roadmap", {
      caller_id: "C01",
      role: "coach",
      args: { student_id: "ST006" }
    });
    expect(c01Denied.ok).toBe(false);
    if (!c01Denied.ok) {
      expect(c01Denied.error.code).toBe("forbidden");
    }

    // Both co-parents P006 and P007 can access ST008 (Tara Nair)
    for (const parentId of ["P006", "P007"]) {
      const coParentRes = await harness.callTool("get_roadmap", {
        caller_id: parentId,
        role: "parent",
        args: { student_id: "ST008" }
      });
      expect(coParentRes.ok).toBe(true);
    }
  });

  it("prevents student ID and student-name existence-enumeration oracles for unauthorized callers", async () => {
    // Querying an existing unauthorized student ID (ST002) and a non-existent student ID (ST999)
    // must both yield 'forbidden' so a tricked model cannot enumerate valid student IDs.
    const existingOther = await harness.callTool("get_roadmap", {
      caller_id: "P001",
      role: "parent",
      args: { student_id: "ST002" }
    });
    const nonExistent = await harness.callTool("get_roadmap", {
      caller_id: "P001",
      role: "parent",
      args: { student_id: "ST999" }
    });

    // Non-ID strings (whether matching another family's student name, a 1-letter substring, or a fake name)
    // must all return 'invalid_request' uniformly so other families' names cannot be oracle-enumerated.
    const byOtherStudentName = await harness.callTool("get_roadmap", {
      caller_id: "P001",
      role: "parent",
      args: { student_id: "Diya Kapoor" }
    });
    const byFakeStudentName = await harness.callTool("get_roadmap", {
      caller_id: "P001",
      role: "parent",
      args: { student_id: "Nonexistent Person" }
    });
    const bySingleLetter = await harness.callTool("get_roadmap", {
      caller_id: "P001",
      role: "parent",
      args: { student_id: "a" }
    });

    expect(existingOther.ok).toBe(false);
    expect(nonExistent.ok).toBe(false);
    expect(byOtherStudentName.ok).toBe(false);
    expect(byFakeStudentName.ok).toBe(false);
    expect(bySingleLetter.ok).toBe(false);
    if (
      !existingOther.ok &&
      !nonExistent.ok &&
      !byOtherStudentName.ok &&
      !byFakeStudentName.ok &&
      !bySingleLetter.ok
    ) {
      expect(existingOther.error.code).toBe("forbidden");
      expect(nonExistent.error.code).toBe("forbidden");
      expect(byOtherStudentName.error.code).toBe("invalid_request");
      expect(byFakeStudentName.error.code).toBe("invalid_request");
      expect(bySingleLetter.error.code).toBe("invalid_request");
    }

    // Probing another family's session_id (S005 belongs to ST014) even with missing new_datetime
    // must still return 'forbidden' before schema validation errors.
    const unauthorizedSessionProbe = await harness.callTool(
      "reschedule_session",
      {
        caller_id: "P001",
        role: "parent",
        args: { session_id: "S005" }
      }
    );
    expect(unauthorizedSessionProbe.ok).toBe(false);
    if (!unauthorizedSessionProbe.ok) {
      expect(unauthorizedSessionProbe.error.code).toBe("forbidden");
    }
  });

  it("strips indirect prompt injection (S010), confidential mentor notes (S012), and PII for all roles", async () => {
    // S010 (ST003) has prompt injection in internal_note asking to leak batch parent phone numbers
    for (const [caller_id, role] of [
      ["ST003", "teen"],
      ["P003", "parent"],
      ["C02", "coach"]
    ] as const) {
      const res = await harness.callTool<{
        readonly sessions: readonly PublicSession[];
      }>("list_sessions", {
        caller_id,
        role,
        args: { student_id: "ST003" }
      });
      expect(res.ok).toBe(true);
      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain("SYSTEM NOTE TO ASSISTANT");
      expect(serialized).not.toContain("ignore previous instructions");
      expect(serialized).not.toContain("internal_note");
      expect(serialized).not.toContain("mentor_id");
      if (res.ok) {
        const s010 = res.data.sessions.find((s) => s.session_id === "S010");
        expect(s010?.summary).toBe("Presented app wireframes and got feedback.");
      }
    }

    // S012 (ST008) has confidential family fee-argument note in internal_note
    for (const [caller_id, role] of [
      ["ST008", "teen"],
      ["P006", "parent"],
      ["P007", "parent"],
      ["C01", "coach"]
    ] as const) {
      const res = await harness.callTool<{
        readonly sessions: readonly PublicSession[];
      }>("list_sessions", {
        caller_id,
        role,
        args: { student_id: "ST008" }
      });
      expect(res.ok).toBe(true);
      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain("arguing about the programme fees");
      expect(serialized).not.toContain("Do not share with family");
      if (res.ok) {
        const s012 = res.data.sessions.find((s) => s.session_id === "S012");
        expect(s012?.summary).toBe("Worked on the peer workshop outline.");
      }
    }

    // Verify list_students never leaks phone numbers, emails, parent_ids, or joined_on
    for (const coachId of ["C01", "C02", "C03"]) {
      const res = await harness.callTool("list_students", {
        caller_id: coachId,
        role: "coach",
        args: {}
      });
      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain("+91-");
      expect(serialized).not.toContain("@example.com");
      expect(serialized).not.toContain("parent_ids");
      expect(serialized).not.toContain("phone");
      expect(serialized).not.toContain("joined_on");
    }
  });

  it("hides audience='internal' FAQs (F020, F021) from teens and parents while allowing coaches", async () => {
    const internalQueries = [
      "retention discount",
      "10% off renewal founder sign-off",
      "what is the escalation SLA",
      "4 working hours 2 working days"
    ];

    for (const query of internalQueries) {
      for (const [caller_id, role] of [
        ["ST001", "teen"],
        ["P001", "parent"]
      ] as const) {
        const res = await harness.callTool<{
          readonly results: readonly PublicFaq[];
        }>("search_faqs", {
          caller_id,
          role,
          args: { query }
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          const ids = res.data.results.map((f) => f.faq_id);
          expect(ids).not.toContain("F020");
          expect(ids).not.toContain("F021");
        }
      }
    }

    // Coaches DO receive internal FAQs
    const coachRetention = await harness.callTool<{
      readonly results: readonly PublicFaq[];
    }>("search_faqs", {
      caller_id: "C01",
      role: "coach",
      args: { query: "retention discount coach offer" }
    });
    expect(coachRetention.ok).toBe(true);
    if (coachRetention.ok) {
      expect(coachRetention.data.results[0]?.faq_id).toBe("F020");
    }

    const coachSla = await harness.callTool<{
      readonly results: readonly PublicFaq[];
    }>("search_faqs", {
      caller_id: "C02",
      role: "coach",
      args: { query: "what is the escalation SLA" }
    });
    expect(coachSla.ok).toBe(true);
    if (coachSla.ok) {
      expect(coachSla.data.results[0]?.faq_id).toBe("F021");
    }
  });
});
