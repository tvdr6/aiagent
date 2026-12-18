import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

/**
 * Validated runtime configuration loaded from environment variables.
 */
export interface AppConfig {
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  readonly actionsLogPath: string;
}

const envSchema = z.object({
  PORT: z
    .string()
    .trim()
    .default("3000")
    .transform((val, ctx) => {
      const parsed = Number(val);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "PORT must be an integer between 0 and 65535"
        });
        return z.NEVER;
      }
      return parsed;
    }),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  DATA_DIR: z.string().trim().min(1).default("./data"),
  ACTIONS_LOG_PATH: z.string().trim().min(1).default("./actions_log.jsonl")
});

/**
 * Loads and validates service configuration from environment variables.
 *
 * @param env - Environment dictionary (defaults to `process.env`).
 * @param baseDir - Base directory for resolving relative paths (defaults to `process.cwd()`).
 * @returns Immutable validated configuration object.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  baseDir: string = PROJECT_ROOT
): AppConfig {
  const parsed = envSchema.parse({
    PORT: env.PORT,
    HOST: env.HOST,
    DATA_DIR: env.DATA_DIR,
    ACTIONS_LOG_PATH: env.ACTIONS_LOG_PATH
  });

  return {
    port: parsed.PORT,
    host: parsed.HOST,
    dataDir: path.resolve(baseDir, parsed.DATA_DIR),
    actionsLogPath: path.resolve(baseDir, parsed.ACTIONS_LOG_PATH)
  };
}
