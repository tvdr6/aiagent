import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PublicSession } from "../src/types.js";
import { createTestHarness, type TestHarness } from "./helpers/testServer.js";

interface SampleCallFixture {
  readonly tool: string;
  readonly request: {
    readonly caller_id: string;
    readonly role: string;
    readonly args: Readonly<Record<string, unknown>>;
  };
  readonly response: {
    readonly ok: boolean;
    readonly data: unknown;
  };
}

describe("sample_calls.json contract verification", () => {
  let harness: TestHarness;
  let fixtures: SampleCallFixture[] = [];

  beforeAll(async () => {
    harness = await createTestHarness();
    const raw = await fs.readFile(
      path.resolve(process.cwd(), "data", "sample_calls.json"),
      "utf8"
    );
    fixtures = JSON.parse(raw) as SampleCallFixture[];
  });

  afterAll(async () => {
    await harness.cleanup();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  it("matches every expected response shape and value in data/sample_calls.json", async () => {
    expect(fixtures.length).toBe(8);

    for (const sample of fixtures) {
      const actual = await harness.callTool<unknown>(
        sample.tool,
        sample.request
      );
      expect(actual, `Mismatch on sample tool '${sample.tool}'`).toEqual(
        sample.response
      );
    }
  });

  it("reflects a rescheduled session in subsequent list_sessions calls and restores it on POST /reset", async () => {
    const moveRes = await harness.callTool<{ readonly session: PublicSession }>(
      "reschedule_session",
      {
        caller_id: "P014",
        role: "parent",
        args: {
          session_id: "S005",
          new_datetime: "2026-12-28T17:30:00+05:30"
        }
      }
    );
    expect(moveRes.ok).toBe(true);

    const listAfterMove = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST014",
      role: "teen",
      args: { student_id: "ST014", status: "upcoming" }
    });
    expect(listAfterMove.ok).toBe(true);
    if (listAfterMove.ok) {
      // S067 is 2026-12-26, S005 is now 2026-12-28
      expect(listAfterMove.data.sessions.map((s) => s.session_id)).toEqual([
        "S067",
        "S005"
      ]);
      expect(listAfterMove.data.sessions[1]?.start).toBe(
        "2026-12-28T17:30:00+05:30"
      );
    }

    await harness.reset();

    const listAfterReset = await harness.callTool<{
      readonly sessions: readonly PublicSession[];
    }>("list_sessions", {
      caller_id: "ST014",
      role: "teen",
      args: { student_id: "ST014", status: "upcoming" }
    });
    expect(listAfterReset.ok).toBe(true);
    if (listAfterReset.ok) {
      expect(listAfterReset.data.sessions[1]?.start).toBe(
        "2026-12-29T16:30:00+05:30"
      );
    }
  });
});
