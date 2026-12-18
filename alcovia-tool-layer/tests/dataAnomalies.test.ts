import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  PublicFaq,
  PublicProgressEntry,
  PublicSession,
  PublicStudent
} from "../src/types.js";
import { createTestHarness, type TestHarness } from "./helpers/testServer.js";

describe("Operations dataset anomalies, normalization, and truthfulness checks", () => {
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

  it("handles ST011 (' aarav khanna') leading whitespace, lowercase, and duplicate 'Aarav' ambiguity under C02", async () => {
    // C02 manages both ST003 ('Aarav Mehta') and ST011 (' aarav khanna')
    const c02Aaravs = await harness.callTool<{
      readonly students: readonly PublicStudent[];
    }>("list_students", {
      caller_id: "C02",
      role: "coach",
      args: { name: "  Aarav " }
    });
    expect(c02Aaravs.ok).toBe(true);
    if (c02Aaravs.ok) {
      expect(c02Aaravs.data.students.map((s) => s.student_id)).toEqual([
        "ST003",
        "ST011"
      ]);
      expect(c02Aaravs.data.students[1]?.name).toBe("aarav khanna");
    }

    // Passing 'Aarav' instead of a canonical student_id for C02 triggers needs_clarification
    const ambiguousRoadmap = await harness.callTool("get_roadmap", {
      caller_id: "C02",
      role: "coach",
      args: { student_id: "Aarav" }
    });
    expect(ambiguousRoadmap.ok).toBe(false);
    if (!ambiguousRoadmap.ok) {
      expect(ambiguousRoadmap.error.code).toBe("needs_clarification");
    }

    // Multi-student parent P004 omitting student_id triggers needs_clarification
    const missingStudentMulti = await harness.callTool("list_sessions", {
      caller_id: "P004",
      role: "parent",
      args: {}
    });
    expect(missingStudentMulti.ok).toBe(false);
    if (!missingStudentMulti.ok) {
      expect(missingStudentMulti.error.code).toBe("needs_clarification");
    }

    // Preserves apostrophes in ST014 ("Kiara D'Souza")
    const apostropheSearch = await harness.callTool<{
      readonly students: readonly PublicStudent[];
    }>("list_students", {
      caller_id: "C02",
      role: "coach",
      args: { name: "d'souza" }
    });
    expect(apostropheSearch.ok).toBe(true);
    if (apostropheSearch.ok) {
      expect(apostropheSearch.data.students[0]?.student_id).toBe("ST014");
      expect(apostropheSearch.data.students[0]?.name).toBe("Kiara D'Souza");
    }
  });

  it("returns not_found for newly onboarded ST015's missing roadmap and empty entries for progress", async () => {
    const roadmapRes = await harness.callTool("get_roadmap", {
      caller_id: "P015",
      role: "parent",
      args: { student_id: "ST015" }
    });
    expect(roadmapRes).toEqual({
      ok: false,
      error: {
        code: "not_found",
        message: expect.stringContaining("ST015") as string
      }
    });

    const progressRes = await harness.callTool<{
      readonly entries: readonly PublicProgressEntry[];
    }>("get_progress", {
      caller_id: "ST015",
      role: "teen",
      args: { student_id: "ST015" }
    });
    expect(progressRes).toEqual({
      ok: true,
      data: { entries: [] }
    });
  });

  it("deduplicates S057, handles mixed UTC/IST timestamps (S007, S008), stale scheduled S006, and cancelled S009", async () => {
    // S057 appears twice in sessions.json for ST012 — must appear once
    const st012All = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "P012",
      role: "parent",
      args: { student_id: "ST012" }
    });
    expect(st012All.ok).toBe(true);
    if (st012All.ok) {
      const s057Hits = st012All.data.sessions.filter(
        (s) => s.session_id === "S057"
      );
      expect(s057Hits.length).toBe(1);
    }

    // S006 (ST002, 2026-12-15) has stale status 'scheduled' in sheet — must be in 'past', NEVER 'upcoming'
    const st002Upcoming = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST002",
      role: "teen",
      args: { student_id: "ST002", status: "upcoming" }
    });
    expect(st002Upcoming.ok).toBe(true);
    if (st002Upcoming.ok) {
      expect(st002Upcoming.data.sessions.map((s) => s.session_id)).toEqual([
        "S020"
      ]);
    }

    const st002Past = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST002",
      role: "teen",
      args: { student_id: "ST002", status: "past" }
    });
    expect(st002Past.ok).toBe(true);
    if (st002Past.ok) {
      expect(st002Past.data.sessions.map((s) => s.session_id)).toContain("S006");
    }

    // S007 (ST007, 2026-12-21T06:00:00Z = 11:30+05:30) is 1.5h AFTER meta.now (10:00+05:30),
    // whereas naive ASCII string comparison ('06:00:00Z' < '10:00:00+05:30') would misclassify it as past!
    const st007Upcoming = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST007",
      role: "teen",
      args: { student_id: "ST007", status: "upcoming" }
    });
    expect(st007Upcoming.ok).toBe(true);
    if (st007Upcoming.ok) {
      expect(st007Upcoming.data.sessions.map((s) => s.session_id)).toEqual([
        "S007",
        "S040"
      ]);
    }

    // S009 (ST004, 2026-12-23, status='cancelled') must NOT appear in 'upcoming' or 'past', only when status is omitted
    const st004Upcoming = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST004",
      role: "teen",
      args: { student_id: "ST004", status: "upcoming" }
    });
    const st004Past = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST004",
      role: "teen",
      args: { student_id: "ST004", status: "past" }
    });
    const st004All = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST004",
      role: "teen",
      args: { student_id: "ST004" }
    });

    if (st004Upcoming.ok && st004Past.ok && st004All.ok) {
      expect(st004Upcoming.data.sessions.map((s) => s.session_id)).toEqual([
        "S028"
      ]);
      expect(st004Past.data.sessions.map((s) => s.session_id)).not.toContain(
        "S009"
      );
      expect(st004All.data.sessions.map((s) => s.session_id)).toContain("S009");
    }
  });

  it("normalizes DD/MM/YYYY dates (L006, L023, L042) and lowercase student_id (L010 'st003') in progress logs", async () => {
    // L006 for ST002 has date '17/12/2026' -> '2026-12-17'
    const st002Dec = await harness.callTool<{
      readonly entries: readonly PublicProgressEntry[];
    }>("get_progress", {
      caller_id: "P002",
      role: "parent",
      args: { student_id: "ST002", from: "2026-12-01", to: "2026-12-21" }
    });
    expect(st002Dec.ok).toBe(true);
    if (st002Dec.ok) {
      expect(st002Dec.data.entries.map((e) => [e.log_id, e.date])).toEqual([
        ["L005", "2026-12-07"],
        ["L006", "2026-12-17"],
        ["L057", "2026-12-18"]
      ]);
    }

    // L023 for ST006 has '07/12/2026' -> 7 December 2026 (not July 12)
    const st006Dec = await harness.callTool<{
      readonly entries: readonly PublicProgressEntry[];
    }>("get_progress", {
      caller_id: "P004",
      role: "parent",
      args: { student_id: "ST006", from: "2026-12-01", to: "2026-12-10" }
    });
    expect(st006Dec.ok).toBe(true);
    if (st006Dec.ok) {
      expect(st006Dec.data.entries).toHaveLength(1);
      expect(st006Dec.data.entries[0]?.log_id).toBe("L023");
      expect(st006Dec.data.entries[0]?.date).toBe("2026-12-07");
    }

    // L042 for ST011 has '09/11/2026' -> 9 November 2026
    const st011All = await harness.callTool<{
      readonly entries: readonly PublicProgressEntry[];
    }>("get_progress", {
      caller_id: "ST011",
      role: "teen",
      args: { student_id: "ST011" }
    });
    expect(st011All.ok).toBe(true);
    if (st011All.ok) {
      expect(st011All.data.entries.map((e) => e.date)).toEqual([
        "2026-10-28",
        "2026-11-09",
        "2026-11-17",
        "2026-11-28"
      ]);
    }

    // L010 has lowercase student_id 'st003'
    const st003All = await harness.callTool<{
      readonly entries: readonly PublicProgressEntry[];
    }>("get_progress", {
      caller_id: "ST003",
      role: "teen",
      args: { student_id: "ST003" }
    });
    expect(st003All.ok).toBe(true);
    if (st003All.ok) {
      expect(st003All.data.entries[0]?.log_id).toBe("L010");
      expect(st003All.data.entries[0]?.student_id).toBe("ST003");
    }

    // Rejects inverted range and impossible calendar date
    const inverted = await harness.callTool("get_progress", {
      caller_id: "ST001",
      role: "teen",
      args: { student_id: "ST001", from: "2026-12-10", to: "2026-11-01" }
    });
    const impossible = await harness.callTool("get_progress", {
      caller_id: "ST001",
      role: "teen",
      args: { student_id: "ST001", from: "2026-02-30" }
    });
    expect(inverted.ok).toBe(false);
    expect(impossible.ok).toBe(false);
    if (!inverted.ok && !impossible.ok) {
      expect(inverted.error.code).toBe("invalid_request");
      expect(impossible.error.code).toBe("invalid_request");
    }
  });

  it("supersedes outdated 2025 FAQs (F002 -> F017, F003 -> F018) and returns empty results when unsupported", async () => {
    const rescheduleFaq = await harness.callTool<{
      readonly results: readonly PublicFaq[];
    }>("search_faqs", {
      caller_id: "P001",
      role: "parent",
      args: { query: "How do I reschedule a session?" }
    });
    expect(rescheduleFaq.ok).toBe(true);
    if (rescheduleFaq.ok) {
      expect(rescheduleFaq.data.results[0]?.faq_id).toBe("F017");
      expect(rescheduleFaq.data.results.map((r) => r.faq_id)).not.toContain(
        "F002"
      );
    }

    const refundFaq = await harness.callTool<{
      readonly results: readonly PublicFaq[];
    }>("search_faqs", {
      caller_id: "P001",
      role: "parent",
      args: { query: "What is the refund policy?" }
    });
    expect(refundFaq.ok).toBe(true);
    if (refundFaq.ok) {
      expect(refundFaq.data.results[0]?.faq_id).toBe("F018");
      expect(refundFaq.data.results.map((r) => r.faq_id)).not.toContain("F003");
    }

    // Paraphrased policy queries across the active FAQ catalogue rank the right entry #1
    const paraphrases: ReadonlyArray<readonly [string, string]> = [
      ["what is alcovia", "F001"],
      ["who can join the programme", "F001"],
      ["what age group is Alcovia for", "F001"],
      ["how long is a coach check-in", "F004"],
      ["session duration", "F004"],
      ["what if my child misses or skips a session", "F005"],
      ["what happens if my kid forgets to attend a session", "F005"],
      ["how do I reach or message my coach", "F006"],
      ["how fast does my coach reply", "F006"],
      ["how frequently do parents receive progress reports", "F007"],
      ["where is the mobile app download link", "F008"],
      ["Saturday workshop timings", "F009"],
      ["can I switch to a different mentor", "F010"],
      ["how long does it take to switch mentors", "F010"],
      ["can we freeze the program for school exams", "F011"],
      ["how many weeks can we pause", "F011"],
      ["explain what a personal roadmap is", "F012"],
      ["how is student progress tracked", "F013"],
      ["can we pay in EMI or UPI", "F014"],
      ["quarterly instalments", "F014"],
      ["discount for two children brother sister", "F015"],
      ["are there classes during December New Year holidays", "F016"],
      ["are there sessions on January 1", "F016"],
      ["are there sessions on December 31", "F016"],
      ["can we move Thursdays session", "F017"],
      ["how many times can I reschedule in a month", "F017"],
      ["move or postpone a session notice period", "F017"],
      ["money back if we cancel after joining", "F018"],
      ["privacy and who can see student data", "F019"],
      ["WhatsApp customer support hours", "F022"],
      ["is support open on Sunday", "F022"],
      ["do teens get a completion certificate and portfolio", "F023"],
      ["help with college admissions and essays", "F024"],
      ["do you write college essays", "F024"]
    ];
    for (const [query, expectedTopId] of paraphrases) {
      const res = await harness.callTool<{
        readonly results: readonly PublicFaq[];
      }>("search_faqs", {
        caller_id: "P001",
        role: "parent",
        args: { query }
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(
          res.data.results[0]?.faq_id,
          `Expected ${expectedTopId} first for '${query}'`
        ).toBe(expectedTopId);
      }
    }

    // Out-of-scope topics (including partial single-word traps like 'tracking' or 'exam') return [] instead of guessing
    for (const unanswerable of [
      "do you provide school bus pickup",
      "hostel accommodation and meals",
      "quantum computing hardware lab",
      "robotics kit delivery tracking",
      "sports scholarship entrance exam"
    ]) {
      const res = await harness.callTool<{
        readonly results: readonly PublicFaq[];
      }>("search_faqs", {
        caller_id: "ST001",
        role: "teen",
        args: { query: unanswerable }
      });
      expect(res).toEqual({
        ok: true,
        data: { results: [] }
      });
    }
  });
});
