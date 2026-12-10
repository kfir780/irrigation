// Simulator entry point: a fake ESP32 on the MQTT broker, for development and tests.
import { randomBytes } from 'node:crypto';
import { ConfigError, loadConfig } from './config.js';
import { DeviceConnection } from './connection.js';
import { SimulatedDevice } from './device.js';

/** The taps wired to the device. Like the firmware, it has its own list (DESIGN.md §6). */
const TAP_IDS = [1, 2, 3, 4, 5, 6];

function log(message: string, data: object = {}): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...data }));
}

function main(): void {
  const config = loadConfig(process.env);
  const millis = () => performance.now();
  const newBootId = () => randomBytes(4).toString('hex');
  const device = new SimulatedDevice(TAP_IDS, millis, newBootId, false, config.resetReason);
  const connection = new DeviceConnection(config, device, millis, log);

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    log('shutting down', { signal });
    try {
      await connection.stop();
      process.exit(0);
    } catch (error) {
      log('shutdown failed', { error: String(error) });
      process.exit(1);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void shutdown(signal);
    });
  }

  connection.start();
}

try {
  main();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
