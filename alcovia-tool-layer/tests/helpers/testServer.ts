import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, type StartedServer } from "../../src/server.js";
import type {
  ActionLogEntry,
  ToolDescriptor,
  ToolResponse
} from "../../src/types.js";

/**
 * Isolated live HTTP test harness backed by `C:\testit\data` and a per-suite temporary JSONL file.
 */
export interface TestHarness {
  readonly server: StartedServer;
  readonly actionsLogPath: string;
  readonly callTool: <T>(
    toolName: string,
    payload: unknown
  ) => Promise<ToolResponse<T>>;
  readonly getTools: () => Promise<
    ToolResponse<{ readonly tools: readonly ToolDescriptor[] }>
  >;
  readonly reset: () => Promise<ToolResponse<{ readonly reset: boolean }>>;
  readonly readActionLog: () => Promise<readonly ActionLogEntry[]>;
  readonly cleanup: () => Promise<void>;
}

/**
 * Starts an isolated HTTP server instance listening on an ephemeral localhost port.
 *
 * @returns Connected {@link TestHarness} for exercising HTTP endpoints.
 */
export async function createTestHarness(): Promise<TestHarness> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "alcovia-test-"));
  const actionsLogPath = path.join(tempDir, "actions_log.jsonl");
  const dataDir = path.resolve(process.cwd(), "data");

  const started = await startServer({
    port: 0,
    host: "127.0.0.1",
    dataDir,
    actionsLogPath
  });

  const callTool = async <T>(
    toolName: string,
    payload: unknown
  ): Promise<ToolResponse<T>> => {
    const response = await fetch(`${started.baseUrl}/tools/${toolName}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return (await response.json()) as ToolResponse<T>;
  };

  const getTools = async (): Promise<
    ToolResponse<{ readonly tools: readonly ToolDescriptor[] }>
  > => {
    const response = await fetch(`${started.baseUrl}/tools`);
    return (await response.json()) as ToolResponse<{
      readonly tools: readonly ToolDescriptor[];
    }>;
  };

  const reset = async (): Promise<
    ToolResponse<{ readonly reset: boolean }>
  > => {
    const response = await fetch(`${started.baseUrl}/reset`, {
      method: "POST"
    });
    return (await response.json()) as ToolResponse<{
      readonly reset: boolean;
    }>;
  };

  const readActionLog = async (): Promise<readonly ActionLogEntry[]> => {
    const content = await fs.readFile(actionsLogPath, "utf8");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ActionLogEntry);
  };

  const cleanup = async (): Promise<void> => {
    await started.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  };

  return {
    server: started,
    actionsLogPath,
    callTool,
    getTools,
    reset,
    readActionLog,
    cleanup
  };
}
