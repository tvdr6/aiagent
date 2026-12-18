import { once } from "node:events";
import http, { type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAppHandler } from "./app.js";
import { loadConfig, type AppConfig } from "./config.js";
import { DataStore } from "./store/datastore.js";

/**
 * Handle to a running HTTP tool service instance.
 */
export interface StartedServer {
  readonly server: Server;
  readonly store: DataStore;
  readonly baseUrl: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

/**
 * Initializes the {@link DataStore} and starts the HTTP tool server.
 *
 * @param config - Validated runtime configuration.
 * @returns Running server handle with deterministic shutdown helper.
 */
export async function startServer(
  config: AppConfig = loadConfig()
): Promise<StartedServer> {
  const store = new DataStore(config.dataDir, config.actionsLogPath);
  await store.initialize();

  const server = http.createServer(createAppHandler(store));
  server.listen(config.port, config.host);
  await once(server, "listening");

  const address = server.address();
  const boundPort =
    typeof address === "object" && address !== null ? address.port : config.port;
  const displayHost =
    config.host === "0.0.0.0" || config.host === "::"
      ? "127.0.0.1"
      : config.host;
  const baseUrl = `http://${displayHost}:${String(boundPort)}`;

  const close = async (): Promise<void> => {
    if (!server.listening) {
      return;
    }
    server.close();
    await once(server, "close");
  };

  return {
    server,
    store,
    baseUrl,
    port: boundPort,
    close
  };
}

async function runCli(): Promise<void> {
  try {
    const config = loadConfig();
    const started = await startServer(config);
    process.stdout.write(
      `Alcovia tool service listening on ${started.baseUrl} (now=${started.store.getNowIso()})\n`
    );

    const handleSignal = (): void => {
      void (async (): Promise<void> => {
        await started.close();
        process.exit(0);
      })();
    };

    process.once("SIGINT", handleSignal);
    process.once("SIGTERM", handleSignal);
  } catch {
    process.stderr.write("Failed to start Alcovia tool service.\n");
    process.exit(1);
  }
}

const currentFilePath = path.resolve(fileURLToPath(import.meta.url));
const invokedFilePath =
  process.argv[1] !== undefined ? path.resolve(process.argv[1]) : "";

if (currentFilePath === invokedFilePath) {
  void runCli();
}
