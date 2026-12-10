// Simulator entry point: a fake ESP32 on the MQTT broker, for development and tests.
import { ConfigError, loadConfig } from './config.js';
import { runDevice } from './connection.js';
import { SimulatedDevice } from './device.js';

/** The taps wired to the device. Like the firmware, it has its own list (DESIGN.md §6). */
const TAP_IDS = [1, 2, 3, 4, 5, 6];

function log(message: string, data: object = {}): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...data }));
}

function main(): void {
  const config = loadConfig(process.env);
  const device = new SimulatedDevice(TAP_IDS, () => performance.now());
  const running = runDevice(config, device, log);

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      log('shutting down', { signal });
      running.stop().then(
        () => process.exit(0),
        (error: unknown) => {
          log('shutdown failed', { error: String(error) });
          process.exit(1);
        },
      );
    });
  }
}

try {
  main();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
