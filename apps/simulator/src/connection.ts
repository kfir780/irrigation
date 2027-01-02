import { TOPICS, type TopicSpec } from '@irrigation/contract';
import { connect, type MqttClient } from 'mqtt';
import type { Config } from './config.js';
import type { Millis, SimulatedDevice } from './device.js';
import { COMMAND_TOPICS, DeviceMessages, OFFLINE, type Log } from './messages.js';

const TICK_MS = 200;

/** Like the real ESP32 (DESIGN.md §4): a new connection takes over an old one that is still open. */
export const CLIENT_ID = 'irrigation-esp32';

/** Connects the device to the broker and keeps it running. Reconnects by itself. */
export class DeviceConnection {
  private readonly client: MqttClient;
  private readonly messages: DeviceMessages;
  private timer: NodeJS.Timeout | undefined;
  private frozen = false;

  constructor(
    config: Config,
    device: SimulatedDevice,
    millis: Millis,
    private readonly log: Log,
  ) {
    this.client = connect(config.mqttUrl, {
      manualConnect: true, // Connects in start().
      clientId: CLIENT_ID,
      username: config.mqttUsername,
      password: config.mqttPassword,
      // A clean session: the broker must not queue commands while the device is
      // offline and deliver an old `open` when it returns (DESIGN.md §4).
      clean: true,
      resubscribe: false, // Done in subscribe(), on every connect.
      keepalive: 15,
      will: {
        topic: TOPICS.status.topic,
        payload: Buffer.from(JSON.stringify(OFFLINE)),
        qos: TOPICS.status.qos,
        retain: TOPICS.status.retain,
      },
    });
    this.messages = new DeviceMessages(
      device,
      millis,
      (spec, payload) => {
        this.publish(spec, payload);
      },
      log,
    );
  }

  private publish({ topic, qos, retain }: TopicSpec, payload: object): void {
    // Not queued while offline: announce() sends the current state on reconnect.
    if (!this.client.connected) return;
    this.log('publish', { topic, payload });
    this.client.publish(topic, JSON.stringify(payload), { qos, retain }, (error) => {
      if (error) this.log('publish failed', { topic, error: error.message });
    });
  }

  private subscribe(): void {
    const topics = COMMAND_TOPICS.map(({ topic }) => topic);
    this.client.subscribe(topics, { qos: 1 }, (error) => {
      if (error) this.log('subscribe failed', { error: error.message });
      else this.messages.announce();
    });
  }

  start(): void {
    this.client.on('connect', () => {
      this.log('connected');
      this.subscribe();
    });
    this.client.on('message', (topic, payload) => {
      if (this.frozen) return;
      this.messages.receive(topic, payload.toString());
    });
    this.client.on('close', () => {
      this.log('disconnected');
    });
    this.client.on('error', (error) => {
      this.log('connection error', { error: error.message });
    });
    this.client.connect();

    this.timer = setInterval(() => {
      this.messages.tick();
    }, TICK_MS);
  }

  /**
   * Drops the connection without a DISCONNECT packet, like an ESP32 losing power, so the
   * broker publishes the Last Will. For tests.
   */
  async crash(): Promise<void> {
    clearInterval(this.timer);
    await this.client.endAsync(true);
  }

  /**
   * Stops answering and publishing, but stays connected, like firmware that hangs while its
   * network keeps running: the broker sees no reason to publish the Last Will. For tests.
   */
  freeze(): void {
    this.frozen = true;
    clearInterval(this.timer);
  }

  /** A clean disconnect does not trigger the Last Will, so it says goodbye first. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    if (this.client.connected) {
      const { topic, qos, retain } = TOPICS.status;
      await this.client.publishAsync(topic, JSON.stringify(OFFLINE), { qos, retain });
    }
    await this.client.endAsync();
  }
}
