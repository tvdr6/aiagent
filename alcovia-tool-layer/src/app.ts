import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { authenticateCaller } from "./auth/guard.js";
import { toolRequestEnvelopeSchema } from "./schemas.js";
import type { DataStore } from "./store/datastore.js";
import { getToolHandler, listToolDescriptors } from "./tools/registry.js";
import {
  ToolError,
  type ErrorCode,
  type ToolErrorResponse,
  type ToolResponse
} from "./types.js";

/** Maximum accepted HTTP request body size (256 KiB). */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Lightweight FIFO async mutex ensuring state mutations, JSONL appends,
 * and `/reset` reloads execute atomically under concurrent HTTP requests.
 */
class AsyncMutex {
  private queue: Array<() => void> = [];
  private locked = false;

  /**
   * Executes an async operation with exclusive access.
   *
   * @param fn - Async callback to execute exclusively.
   * @returns Result of `fn`.
   */
  public async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    while (this.locked) {
      await this.waitForTurn();
    }
    this.locked = true;
    try {
      return await fn();
    } finally {
      this.locked = false;
      const next = this.queue.shift();
      if (next !== undefined) {
        next();
      }
    }
  }

  private async waitForTurn(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: ToolResponse<unknown>
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function makeErrorPayload(
  code: ErrorCode,
  message: string
): ToolErrorResponse {
  return {
    ok: false,
    error: { code, message }
  };
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new ToolError(
        "invalid_request",
        "Request payload exceeds maximum allowed size."
      );
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks).toString("utf8");
}

function parseJsonBody(rawBody: string): unknown {
  if (rawBody.trim().length === 0) {
    throw new ToolError("invalid_request", "Request body cannot be empty.");
  }
  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    throw new ToolError("invalid_request", "Request body must be valid JSON.");
  }
}

function normalizePathname(rawUrl: string | undefined): string {
  const urlObj = new URL(rawUrl ?? "/", "http://localhost");
  const trimmed = urlObj.pathname.replace(/\/+$/, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

/**
 * Creates the Node HTTP request listener exposing:
 * - `GET /tools`
 * - `POST /tools/<tool_name>`
 * - `POST /reset`
 *
 * All domain errors are caught in one boundary and mapped to sanitized
 * `{ ok: false, error: { code, message } }` JSON responses without leaking internals.
 *
 * @param store - Initialized {@link DataStore} instance.
 * @returns Node {@link RequestListener} callback.
 */
export function createAppHandler(store: DataStore): RequestListener {
  const mutex = new AsyncMutex();

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    try {
      const method = (req.method ?? "GET").toUpperCase();
      const pathname = normalizePathname(req.url);

      if (method === "GET" && pathname === "/tools") {
        sendJson(res, 200, {
          ok: true,
          data: {
            tools: listToolDescriptors()
          }
        });
        return;
      }

      if (method === "POST" && pathname === "/reset") {
        // Consume any optional body stream cleanly before resetting
        await readRequestBody(req);
        await mutex.runExclusive(async () => {
          await store.reset();
        });
        sendJson(res, 200, {
          ok: true,
          data: { reset: true }
        });
        return;
      }

      if (pathname.startsWith("/tools/")) {
        if (method !== "POST") {
          throw new ToolError(
            "invalid_request",
            "Tool invocation requires HTTP POST."
          );
        }

        let toolName = "";
        try {
          toolName = decodeURIComponent(pathname.slice("/tools/".length)).trim();
        } catch {
          throw new ToolError("invalid_request", "Malformed tool URL path.");
        }

        if (toolName.length === 0 || toolName.includes("/")) {
          throw new ToolError("not_found", "Unknown tool endpoint.");
        }

        const handler = getToolHandler(toolName);
        if (handler === undefined) {
          throw new ToolError("not_found", `Unknown tool '${toolName}'.`);
        }

        const rawBody = await readRequestBody(req);
        const jsonBody = parseJsonBody(rawBody);
        if (
          typeof jsonBody !== "object" ||
          jsonBody === null ||
          Array.isArray(jsonBody)
        ) {
          throw new ToolError(
            "invalid_request",
            "Request body must be a JSON object with 'caller_id', 'role', and 'args'."
          );
        }

        const envelopeParsed = toolRequestEnvelopeSchema.safeParse(jsonBody);
        if (!envelopeParsed.success) {
          const issue =
            envelopeParsed.error.issues[0]?.message ??
            "Invalid tool request envelope.";
          throw new ToolError("invalid_request", issue);
        }

        const resultData = await mutex.runExclusive(async () => {
          const caller = authenticateCaller(
            store,
            envelopeParsed.data.caller_id,
            envelopeParsed.data.role
          );
          return handler(store, caller, envelopeParsed.data.args);
        });

        sendJson(res, 200, {
          ok: true,
          data: resultData
        });
        return;
      }

      throw new ToolError("not_found", `Endpoint '${method} ${pathname}' not found.`);
    } catch (err: unknown) {
      if (err instanceof ToolError) {
        sendJson(res, 200, makeErrorPayload(err.code, err.message));
        return;
      }
      // Never expose internal exception messages or stack traces to clients
      sendJson(
        res,
        200,
        makeErrorPayload(
          "invalid_request",
          "The request could not be processed due to an unexpected format or internal validation error."
        )
      );
    }
  };

  return (req: IncomingMessage, res: ServerResponse): void => {
    void handleRequest(req, res);
  };
}
