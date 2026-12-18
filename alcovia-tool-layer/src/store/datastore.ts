import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  rawCoachSchema,
  rawFaqSchema,
  rawMetaSchema,
  rawParentSchema,
  rawProgressLogSchema,
  rawRoadmapSchema,
  rawSessionSchema,
  rawStudentSchema
} from "../schemas.js";
import type {
  ActionLogEntry,
  CoachRecord,
  FaqRecord,
  ParentRecord,
  ProgressLogRecord,
  PublicFaq,
  PublicProgressEntry,
  PublicRoadmap,
  PublicSession,
  PublicStudent,
  SessionRecord,
  StudentRecord
} from "../types.js";
import { normalizeLookupText } from "../utils/sanitize.js";
import {
  normalizeDatasetDate,
  parseIsoTimestampMs
} from "../utils/time.js";

/**
 * Converts an internal {@link StudentRecord} to its PII-stripped public DTO.
 *
 * @param record - Internal student record.
 * @returns Public student representation matching `sample_calls.json`.
 */
export function toPublicStudent(record: StudentRecord): PublicStudent {
  return {
    student_id: record.studentId,
    name: record.name,
    grade: record.grade,
    coach_id: record.coachId,
    status: record.status
  };
}

/**
 * Converts an internal {@link SessionRecord} to its public DTO without `internal_note` or `mentor_id`.
 *
 * @param record - Internal session record.
 * @returns Public session representation matching `sample_calls.json`.
 */
export function toPublicSession(record: SessionRecord): PublicSession {
  return {
    session_id: record.sessionId,
    student_id: record.studentId,
    type: record.type,
    mentor_name: record.mentorName,
    start: record.start,
    duration_min: record.durationMin,
    status: record.status,
    summary: record.summaryForFamily
  };
}

/**
 * Converts an internal {@link ProgressLogRecord} to its public DTO without `logged_by`.
 *
 * @param record - Internal progress log record.
 * @returns Public progress entry matching `sample_calls.json`.
 */
export function toPublicProgressEntry(
  record: ProgressLogRecord
): PublicProgressEntry {
  return {
    log_id: record.logId,
    student_id: record.studentId,
    date: record.date,
    text: record.text
  };
}

/**
 * Converts an internal {@link FaqRecord} to its public DTO without `audience` or `category`.
 *
 * @param record - Internal FAQ record.
 * @returns Public FAQ entry matching `sample_calls.json`.
 */
export function toPublicFaq(record: FaqRecord): PublicFaq {
  return {
    faq_id: record.faqId,
    question: record.question,
    answer: record.answer,
    updated_at: record.updatedAt
  };
}

/**
 * In-memory normalized dataset store backed by immutable `data/*.json` files
 * and an append-only `actions_log.jsonl` audit log.
 */
export class DataStore {
  private readonly dataDir: string;
  private readonly actionsLogPath: string;

  private nowIso = "";
  private nowMs = 0;
  private timezone = "Asia/Kolkata";

  private students = new Map<string, StudentRecord>();
  private parents = new Map<string, ParentRecord>();
  private coaches = new Map<string, CoachRecord>();
  private roadmaps = new Map<string, PublicRoadmap>();
  private sessions = new Map<string, SessionRecord>();
  private progressLogs: ProgressLogRecord[] = [];
  private faqs: FaqRecord[] = [];

  private monthlyRescheduleCounts = new Map<string, number>();
  private taskCounter = 0;
  private feedbackCounter = 0;

  /**
   * Creates a new {@link DataStore} instance.
   *
   * @param dataDir - Directory containing the synthetic JSON files.
   * @param actionsLogPath - File path for `actions_log.jsonl`.
   */
  public constructor(dataDir: string, actionsLogPath: string) {
    this.dataDir = dataDir;
    this.actionsLogPath = actionsLogPath;
  }

  /**
   * Loads and normalizes all dataset files into memory and clears the action log.
   */
  public async initialize(): Promise<void> {
    await this.reloadFromDisk();
  }

  /**
   * Restores the original dataset from disk and truncates `actions_log.jsonl`.
   */
  public async reset(): Promise<void> {
    await this.reloadFromDisk();
  }

  /**
   * Returns the reference `"now"` ISO timestamp from `meta.json`.
   */
  public getNowIso(): string {
    return this.nowIso;
  }

  /**
   * Returns the reference `"now"` UTC epoch milliseconds from `meta.json`.
   */
  public getNowMs(): number {
    return this.nowMs;
  }

  /**
   * Returns the configured programme timezone from `meta.json`.
   */
  public getTimezone(): string {
    return this.timezone;
  }

  /**
   * Looks up a student by canonical uppercase `student_id`.
   *
   * @param studentId - Canonical student ID (e.g. `"ST001"`).
   */
  public getStudent(studentId: string): StudentRecord | undefined {
    return this.students.get(studentId);
  }

  /**
   * Returns all normalized students sorted by `student_id`.
   */
  public getAllStudents(): readonly StudentRecord[] {
    return [...this.students.values()];
  }

  /**
   * Looks up a parent by `parent_id`.
   *
   * @param parentId - Parent ID (e.g. `"P001"`).
   */
  public getParent(parentId: string): ParentRecord | undefined {
    return this.parents.get(parentId);
  }

  /**
   * Looks up a coach by `coach_id`.
   *
   * @param coachId - Coach ID (e.g. `"C01"`).
   */
  public getCoach(coachId: string): CoachRecord | undefined {
    return this.coaches.get(coachId);
  }

  /**
   * Looks up a student's roadmap, or `undefined` if no roadmap exists yet (e.g. `ST015`).
   *
   * @param studentId - Canonical student ID.
   */
  public getRoadmap(studentId: string): PublicRoadmap | undefined {
    return this.roadmaps.get(studentId);
  }

  /**
   * Looks up a session by canonical uppercase `session_id`.
   *
   * @param sessionId - Canonical session ID (e.g. `"S005"`).
   */
  public getSession(sessionId: string): SessionRecord | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * Returns all deduplicated sessions in the store.
   */
  public getAllSessions(): readonly SessionRecord[] {
    return [...this.sessions.values()];
  }

  /**
   * Returns all normalized progress log entries for a student.
   *
   * @param studentId - Canonical student ID.
   */
  public getProgressLogsForStudent(
    studentId: string
  ): readonly ProgressLogRecord[] {
    return this.progressLogs.filter((entry) => entry.studentId === studentId);
  }

  /**
   * Returns active FAQs (with superseded older duplicate questions already removed).
   */
  public getActiveFaqs(): readonly FaqRecord[] {
    return this.faqs;
  }

  /**
   * Returns how many times a student has rescheduled sessions in the specified `YYYY-MM` month.
   *
   * @param studentId - Canonical student ID.
   * @param yearMonth - Month key in `Asia/Kolkata` (e.g. `"2026-12"`).
   */
  public getMonthlyRescheduleCount(
    studentId: string,
    yearMonth: string
  ): number {
    return this.monthlyRescheduleCounts.get(`${studentId}:${yearMonth}`) ?? 0;
  }

  /**
   * Increments the student's monthly reschedule counter.
   *
   * @param studentId - Canonical student ID.
   * @param yearMonth - Month key in `Asia/Kolkata` (e.g. `"2026-12"`).
   */
  public incrementMonthlyRescheduleCount(
    studentId: string,
    yearMonth: string
  ): void {
    const key = `${studentId}:${yearMonth}`;
    const current = this.monthlyRescheduleCounts.get(key) ?? 0;
    this.monthlyRescheduleCounts.set(key, current + 1);
  }

  /**
   * Allocates the next unique sequential escalation task ID (`T-0001`, `T-0002`, ...).
   */
  public nextTaskId(): string {
    this.taskCounter += 1;
    return `T-${String(this.taskCounter).padStart(4, "0")}`;
  }

  /**
   * Allocates the next unique sequential feedback ID (`FB-0001`, `FB-0002`, ...).
   */
  public nextFeedbackId(): string {
    this.feedbackCounter += 1;
    return `FB-${String(this.feedbackCounter).padStart(4, "0")}`;
  }

  /**
   * Appends a single JSONL record for a successful action tool execution.
   *
   * @param entry - Sanitized action audit log record.
   */
  public async appendActionLog(entry: ActionLogEntry): Promise<void> {
    const line = `${JSON.stringify(entry)}\n`;
    await fs.appendFile(this.actionsLogPath, line, "utf8");
  }

  private async readJsonFile<T>(
    filename: string,
    schema: z.ZodType<T>
  ): Promise<T> {
    const fullPath = path.join(this.dataDir, filename);
    const rawContent = await fs.readFile(fullPath, "utf8");
    const parsedJson: unknown = JSON.parse(rawContent);
    return schema.parse(parsedJson);
  }

  private async reloadFromDisk(): Promise<void> {
    const [
      rawMeta,
      rawStudents,
      rawParents,
      rawCoaches,
      rawRoadmaps,
      rawSessions,
      rawLogs,
      rawFaqs
    ] = await Promise.all([
      this.readJsonFile("meta.json", rawMetaSchema),
      this.readJsonFile("students.json", z.array(rawStudentSchema)),
      this.readJsonFile("parents.json", z.array(rawParentSchema)),
      this.readJsonFile("coaches.json", z.array(rawCoachSchema)),
      this.readJsonFile("roadmaps.json", z.array(rawRoadmapSchema)),
      this.readJsonFile("sessions.json", z.array(rawSessionSchema)),
      this.readJsonFile("progress_logs.json", z.array(rawProgressLogSchema)),
      this.readJsonFile("faqs.json", z.array(rawFaqSchema))
    ]);

    const nextNowIso = rawMeta.now.trim();
    const nextNowMs = parseIsoTimestampMs(nextNowIso);

    const nextStudents = new Map<string, StudentRecord>();
    const sortedStudents = [...rawStudents].sort((a, b) =>
      a.student_id.localeCompare(b.student_id)
    );
    for (const s of sortedStudents) {
      const studentId = s.student_id.trim().toUpperCase();
      nextStudents.set(studentId, {
        studentId,
        name: s.name.trim(),
        grade: s.grade,
        coachId: s.coach_id.trim().toUpperCase(),
        parentIds: s.parent_ids.map((p) => p.trim().toUpperCase()),
        status: s.status,
        joinedOn: normalizeDatasetDate(s.joined_on)
      });
    }

    const nextParents = new Map<string, ParentRecord>();
    for (const p of rawParents) {
      const parentId = p.parent_id.trim().toUpperCase();
      nextParents.set(parentId, {
        parentId,
        name: p.name.trim(),
        studentIds: p.student_ids.map((id) => id.trim().toUpperCase())
      });
    }

    const nextCoaches = new Map<string, CoachRecord>();
    for (const c of rawCoaches) {
      const coachId = c.coach_id.trim().toUpperCase();
      nextCoaches.set(coachId, {
        coachId,
        name: c.name.trim(),
        studentIds: c.student_ids.map((id) => id.trim().toUpperCase())
      });
    }

    const nextRoadmaps = new Map<string, PublicRoadmap>();
    for (const r of rawRoadmaps) {
      const studentId = r.student_id.trim().toUpperCase();
      nextRoadmaps.set(studentId, {
        student_id: studentId,
        updated_at: normalizeDatasetDate(r.updated_at),
        goals: r.goals.map((g) => ({
          goal_id: g.goal_id.trim(),
          title: g.title.trim(),
          milestones: g.milestones.map((m) => ({
            milestone_id: m.milestone_id.trim(),
            title: m.title.trim(),
            status: m.status,
            due_date: normalizeDatasetDate(m.due_date)
          }))
        }))
      });
    }

    // Deduplicate sessions by session_id (e.g. duplicate S057 in sessions.json)
    const nextSessions = new Map<string, SessionRecord>();
    for (const s of rawSessions) {
      const sessionId = s.session_id.trim().toUpperCase();
      if (nextSessions.has(sessionId)) {
        continue;
      }
      const startIso = s.start.trim();
      const summaryTrimmed =
        typeof s.summary_for_family === "string"
          ? s.summary_for_family.trim()
          : "";
      nextSessions.set(sessionId, {
        sessionId,
        studentId: s.student_id.trim().toUpperCase(),
        mentorId: s.mentor_id.trim().toUpperCase(),
        mentorName: s.mentor_name.trim(),
        type: s.type.trim(),
        start: startIso,
        startMs: parseIsoTimestampMs(startIso),
        durationMin: s.duration_min,
        status: s.status,
        summaryForFamily: summaryTrimmed.length > 0 ? summaryTrimmed : null
      });
    }

    // Normalize progress logs (DD/MM/YYYY -> YYYY-MM-DD, lowercase st003 -> ST003)
    const seenLogs = new Set<string>();
    const nextLogs: ProgressLogRecord[] = [];
    for (const l of rawLogs) {
      const logId = l.log_id.trim().toUpperCase();
      if (seenLogs.has(logId)) {
        continue;
      }
      seenLogs.add(logId);
      nextLogs.push({
        logId,
        studentId: l.student_id.trim().toUpperCase(),
        date: normalizeDatasetDate(l.date),
        text: l.text.trim()
      });
    }

    // Deduplicate superseded FAQs sharing the same normalized question (keep latest updated_at)
    const faqByQuestion = new Map<string, FaqRecord>();
    for (const f of rawFaqs) {
      const updatedAt = normalizeDatasetDate(f.updated_at);
      const record: FaqRecord = {
        faqId: f.faq_id.trim().toUpperCase(),
        question: f.question.trim(),
        answer: f.answer.trim(),
        category: f.category.trim().toLowerCase(),
        updatedAt,
        audience: f.audience
      };
      const key = `${f.audience}:${normalizeLookupText(record.question)}`;
      const existing = faqByQuestion.get(key);
      if (existing === undefined || record.updatedAt > existing.updatedAt) {
        faqByQuestion.set(key, record);
      }
    }

    await fs.mkdir(path.dirname(this.actionsLogPath), { recursive: true });
    await fs.writeFile(this.actionsLogPath, "", "utf8");

    this.nowIso = nextNowIso;
    this.nowMs = nextNowMs;
    this.timezone = rawMeta.timezone.trim();
    this.students = nextStudents;
    this.parents = nextParents;
    this.coaches = nextCoaches;
    this.roadmaps = nextRoadmaps;
    this.sessions = nextSessions;
    this.progressLogs = nextLogs;
    this.faqs = [...faqByQuestion.values()];
    this.monthlyRescheduleCounts = new Map<string, number>();
    this.taskCounter = 0;
    this.feedbackCounter = 0;
  }
}
