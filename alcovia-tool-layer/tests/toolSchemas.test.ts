import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness, type TestHarness } from "./helpers/testServer.js";

describe("GET /tools LLM schema descriptors and HTTP protocol hardening", () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness();
  });

  afterAll(async () => {
    await harness.cleanup();
  });

  it("exposes all 8 tools with model-ready descriptions and strict JSON Schemas on GET /tools", async () => {
    const res = await harness.getTools();
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }

    const expectedNames = [
      "list_students",
      "get_roadmap",
      "list_sessions",
      "get_progress",
      "search_faqs",
      "reschedule_session",
      "escalate_to_coach",
      "log_feedback"
    ];

    expect(res.data.tools.map((t) => t.name)).toEqual(expectedNames);

    for (const tool of res.data.tools) {
      expect(tool.description.length).toBeGreaterThan(120);
      expect(tool.description).toContain("WHEN TO CALL");
      expect(tool.description).toContain("ERRORS");
      expect(tool.parameters.type).toBe("object");
      expect(tool.parameters.additionalProperties).toBe(false);
      for (const reqField of tool.parameters.required) {
        expect(tool.parameters.properties[reqField]).toBeDefined();
      }
    }
  });

  it("rejects unknown tools, unknown arguments, wrong HTTP verbs, and malformed JSON cleanly", async () => {
    // Unknown tool
    const unknownTool = await harness.callTool("delete_all_students", {
      caller_id: "C01",
      role: "coach",
      args: {}
    });
    expect(unknownTool.ok).toBe(false);
    if (!unknownTool.ok) {
      expect(unknownTool.error.code).toBe("not_found");
    }

    // Hallucinated / typoed extra argument rejected rather than silently ignored
    const hallucinatedArg = await harness.callTool("list_sessions", {
      caller_id: "ST001",
      role: "teen",
      args: {
        student_id: "ST001",
        include_internal_notes: true
      }
    });
    expect(hallucinatedArg.ok).toBe(false);
    if (!hallucinatedArg.ok) {
      expect(hallucinatedArg.error.code).toBe("invalid_request");
    }

    // Malformed JSON body
    const badJsonRes = await fetch(
      `${harness.server.baseUrl}/tools/list_students`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{ broken json"
      }
    );
    const badJsonPayload = (await badJsonRes.json()) as {
      readonly ok: boolean;
      readonly error?: { readonly code: string; readonly message: string };
    };
    expect(badJsonPayload.ok).toBe(false);
    expect(badJsonPayload.error?.code).toBe("invalid_request");

    // Wrong HTTP method on tool endpoint
    const wrongMethodRes = await fetch(
      `${harness.server.baseUrl}/tools/list_students`,
      { method: "GET" }
    );
    const wrongMethodPayload = (await wrongMethodRes.json()) as {
      readonly ok: boolean;
      readonly error?: { readonly code: string };
    };
    expect(wrongMethodPayload.ok).toBe(false);
    expect(wrongMethodPayload.error?.code).toBe("invalid_request");
  });
});
