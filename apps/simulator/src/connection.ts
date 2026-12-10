import { TOPICS } from '@irrigation/contract';
import { connect } from 'mqtt';
import type { Config } from './config.js';
import type { SimulatedDevice } from './device.js';
import { COMMAND_TOPICS, DeviceMessages, OFFLINE, type Log } from './messages.js';

const TICK_MS = 200;

/** Connect the device to the broker and keep it running. Reconnects by itself. */
export function runDevice(config: Config, device: SimulatedDevice, log: Log) {
  const client = connect(config.mqttUrl, {
    username: config.mqttUsername,
    password: config.mqttPassword,
    // A clean session: the broker must not queue commands while the device is
    // offline and deliver an old `open` when it returns.
    clean: true,
    resubscribe: false, // Done below, on every connect.
    keepalive: 15,
    will: {
      topic: TOPICS.status.topic,
      payload: Buffer.from(JSON.stringify(OFFLINE)),
      qos: TOPICS.status.qos,
      retain: TOPICS.status.retain,
    },
  });

  const messages = new DeviceMessages(
    device,
    ({ topic, qos, retain }, payload) => {
      // Not queued while offline: announce() sends the current state on reconnect.
      if (!client.connected) return;
      log('publish', { topic, payload });
      client.publish(topic, JSON.stringify(payload), { qos, retain }, (error) => {
        if (error) log('publish failed', { topic, error: error.message });
      });
    },
    log,
  );

  client.on('connect', () => {
    log('connected');
    client.subscribe(
      COMMAND_TOPICS.map(({ topic }) => topic),
      { qos: 1 },
      (error) => {
        if (error) log('subscribe failed', { error: error.message });
        else messages.announce();
      },
    );
  });
  client.on('message', (topic, payload) => {
    messages.receive(topic, payload.toString());
  });
  client.on('close', () => {
    log('disconnected');
  });
  client.on('error', (error) => {
    log('connection error', { error: error.message });
  });

  const timer = setInterval(() => {
    messages.tick();
  }, TICK_MS);

  return {
    /** A clean disconnect does not trigger the Last Will, so say goodbye first. */
    async stop(): Promise<void> {
      clearInterval(timer);
      if (client.connected) {
        const { topic, qos, retain } = TOPICS.status;
        await client.publishAsync(topic, JSON.stringify(OFFLINE), { qos, retain });
      }
      await client.endAsync();
    },
  };
}
