import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';

/** The same image as docker-compose.dev.yml and the Pi. Keep the versions equal. */
export const MOSQUITTO_IMAGE = 'eclipse-mosquitto:2.1.4-alpine';

const CONFIG_FILE = fileURLToPath(
  new URL('../../../../docker/mosquitto/mosquitto.dev.conf', import.meta.url),
);
const MQTT_PORT = 1883;

/** A port that was free a moment ago, so the broker keeps it across restarts. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * A real Mosquitto in Docker, with the dev config: a password, no anonymous access and no
 * persistence, so a restart forgets every retained message. For integration tests only.
 */
export class TestBroker {
  private constructor(
    private readonly container: StartedTestContainer,
    readonly url: string,
    readonly username: string,
    readonly password: string,
  ) {}

  static async start(): Promise<TestBroker> {
    const username = 'integration';
    const password = randomUUID();
    const port = await freePort();
    const container = await new GenericContainer(MOSQUITTO_IMAGE)
      .withExposedPorts({ container: MQTT_PORT, host: port })
      .withEnvironment({ MQTT_USERNAME: username, MQTT_PASSWORD: password })
      .withCopyFilesToContainer([
        { source: CONFIG_FILE, target: '/mosquitto/config/mosquitto.conf' },
      ])
      // The same start-up as docker-compose.dev.yml: create the password file, then run.
      .withCommand([
        'sh',
        '-c',
        [
          'rm -f /mosquitto/passwords',
          'mosquitto_passwd -b -c /mosquitto/passwords "$MQTT_USERNAME" "$MQTT_PASSWORD"',
          'chown mosquitto:mosquitto /mosquitto/passwords',
          'exec mosquitto -c /mosquitto/config/mosquitto.conf',
        ].join('\n'),
      ])
      .withWaitStrategy(Wait.forLogMessage(/mosquitto version .* running/))
      .start();
    return new TestBroker(container, `mqtt://127.0.0.1:${String(port)}`, username, password);
  }

  /** Same port and password; every client is disconnected and retained messages are lost. */
  async restart(): Promise<void> {
    await this.container.restart();
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}
