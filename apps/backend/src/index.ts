// Backend entry point: load config, start the backend, listen, shut down cleanly.
import { Backend } from './backend.js';
import { systemClock } from './clock.js';
import { ConfigError, loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const backend = new Backend(config, systemClock);
  const { app } = backend;
  backend.start();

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
