// The liveness check relies on the retain flag meaning "stored earlier", never "published
// retained" (DESIGN.md §4, Liveness). Checked against real Mosquitto, not a fake.
import { TOPICS } from '@irrigation/contract';
import Fastify from 'fastify';
import { connectAsync, type MqttClient } from 'mqtt';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestBroker } from '../testing/broker.js';
import { MqttTransport } from './transport.js';

let broker: TestBroker;
let device: MqttClient;
let transport: MqttTransport;
beforeEach(async () => {
  broker = await TestBroker.start();
  device = await connectAsync(broker.url, {
    username: broker.username,
    password: broker.password,
  });
  const config = {
    mqttUrl: broker.url,
    mqttUsername: broker.username,
    mqttPassword: broker.password,
  };
  transport = new MqttTransport(config, Fastify({ logger: false }).log);
});
afterEach(async () => {
  await transport.stop();
  await device.endAsync();
  await broker.stop();
});

/** Published by the device the way the ESP32 does: retained. */
async function publishState(n: number): Promise<void> {
  const { topic, qos, retain } = TOPICS.state;
  expect(retain).toBe(true);
  await device.publishAsync(topic, JSON.stringify({ n }), { qos, retain });
}

it('marks the stored state on subscribe as retained, and a live one as not', async () => {
  await publishState(1); // Before the backend subscribes: the broker stores it.
  const received: { text: string; retained: boolean }[] = [];
  const connected = vi.fn();
  transport.start([TOPICS.state], {
    connected,
    disconnected: vi.fn(),
    message: (_topic, text, retained) => received.push({ text, retained }),
  });
  await vi.waitFor(() => {
    expect(connected).toHaveBeenCalled();
    expect(received).toHaveLength(1);
  });

  await publishState(2); // While subscribed: also published retained, but sent live.

  await vi.waitFor(() => {
    expect(received).toEqual([
      { text: '{"n":1}', retained: true },
      { text: '{"n":2}', retained: false },
    ]);
  });
});
