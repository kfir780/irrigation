// Backend entry point: load config, build the app, open the DB, listen, shut down cleanly.
import { registerApi } from './api.js';
import { buildApp } from './app.js';
import { systemClock } from './clock.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db/database.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const app = buildApp({ logger: { level: config.logLevel } });

  const db = openDatabase(config.dbPath);
  app.log.info({ dbPath: config.dbPath }, 'database ready');
  // Runs on app.close(), after in-flight requests have finished.
  app.addHook('onClose', () => {
    db.$client.close();
  });
  registerApi(app, { db, clock: systemClock });

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void shutdown(signal);
    });
  }

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  // The logger may not exist yet (e.g. invalid config), so write to stderr.
  const message =
    error instanceof ConfigError
      ? error.message
      : `Fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
