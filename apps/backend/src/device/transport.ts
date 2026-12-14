import type { TopicSpec } from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import { connect, type MqttClient } from 'mqtt';
import type { Config } from '../config.js';

export interface TransportHandlers {
  /** Connected and subscribed. Called again after every reconnect. */
  connected(): void;
  disconnected(): void;
  /** `retained`: stored by the broker earlier, not sent just now. */
  message(topic: string, text: string, retained: boolean): void;
}

/** The connection to the broker, as the gateway sees it. Tests use a fake. */
export interface Transport {
  start(topics: readonly TopicSpec[], handlers: TransportHandlers): void;
  /** Returns false, and sends nothing now or later, if the broker is not connected. */
  publish(spec: TopicSpec, payload: object): boolean;
}

export class MqttTransport implements Transport {
  private readonly client: MqttClient;
  private ready = false;
  /** Message ids the broker has not confirmed yet. */
  private readonly unconfirmed = new Set<number>();

  constructor(
    config: Pick<Config, 'mqttUrl' | 'mqttUsername' | 'mqttPassword'>,
    private readonly log: FastifyBaseLogger,
    reconnectPeriod = 5_000,
  ) {
    this.client = connect(config.mqttUrl, {
      manualConnect: true, // Connects in start().
      username: config.mqttUsername,
      password: config.mqttPassword,
      clean: true,
      resubscribe: false, // Done in subscribe(), on every connect.
      keepalive: 15,
      reconnectPeriod,
    });
  }

  private subscribe(topics: readonly TopicSpec[], handlers: TransportHandlers): void {
    const names = topics.map(({ topic }) => topic);
    // The retain flag must mean "stored earlier, sent because we subscribed", never "it was
    // published retained": the liveness check counts only live states (DESIGN.md §4). MQTT 3.1.1
    // (mqtt.js's default) always works this way; in MQTT 5, only with retain-as-published off.
    this.client.subscribe(names, { qos: 1, rap: false }, (error) => {
      if (error) {
        this.log.error({ err: error, topics: names }, 'MQTT subscribe failed');
        return;
      }
      this.ready = true;
      this.log.info('MQTT connected');
      handlers.connected();
    });
  }

  /**
   * mqtt.js sends unconfirmed messages again after a reconnect. An old `open`
   * must never arrive late and start watering, so forget them instead.
   */
  private dropUnconfirmed(): void {
    for (const messageId of this.unconfirmed) this.client.removeOutgoingMessage(messageId);
    this.unconfirmed.clear();
  }

  start(topics: readonly TopicSpec[], handlers: TransportHandlers): void {
    this.client.on('connect', () => {
      this.subscribe(topics, handlers);
    });
    this.client.on('message', (topic, payload, packet) => {
      handlers.message(topic, payload.toString(), packet.retain);
    });
    this.client.on('close', () => {
      this.dropUnconfirmed();
      if (!this.ready) return; // A failed attempt to connect.
      this.ready = false;
      this.log.warn('MQTT disconnected');
      handlers.disconnected();
    });
    this.client.on('error', (error) => {
      this.log.error({ err: error }, 'MQTT connection error');
    });
    this.client.connect();
  }

  publish({ topic, qos, retain }: TopicSpec, payload: object): boolean {
    if (!this.ready || !this.client.connected) return false;
    let messageId = 0; // Real ids start at 1.
    this.client.publish(topic, JSON.stringify(payload), { qos, retain }, (error) => {
      this.unconfirmed.delete(messageId);
      if (error) this.log.error({ err: error, topic, payload }, 'MQTT publish not confirmed');
    });
    messageId = this.client.getLastMessageId();
    this.unconfirmed.add(messageId);
    return true;
  }

  async stop(): Promise<void> {
    this.ready = false;
    this.dropUnconfirmed(); // Otherwise endAsync() waits for the broker, maybe forever.
    await this.client.endAsync();
  }
}
