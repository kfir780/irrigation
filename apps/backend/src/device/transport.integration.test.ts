import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { TOPICS } from '@irrigation/contract';
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MqttTransport } from './transport.js';

// A minimal broker, written as raw MQTT 3.1.1 packets, that never confirms a publish.
const CONNECT = 1;
const PUBLISH = 3;
const SUBSCRIBE = 8;

let sockets: Socket[];
let published: string[];
let server: Server;
let transport: MqttTransport;
beforeEach(async () => {
  sockets = [];
  published = [];
  server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined); // Resets are expected here.
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      // Every packet in this test is shorter than 128 bytes, so its length is one byte.
      while (buffer.length >= 2 && buffer.length >= 2 + buffer.readUInt8(1)) {
        const packet = buffer.subarray(0, 2 + buffer.readUInt8(1));
        buffer = buffer.subarray(packet.length);
        const type = packet.readUInt8(0) >> 4;
        if (type === CONNECT) socket.write(Buffer.from([0x20, 2, 0, 0]));
        if (type === SUBSCRIBE) {
          socket.write(Buffer.from([0x90, 3, packet.readUInt8(2), packet.readUInt8(3), 1]));
        }
        if (type === PUBLISH) published.push(packet.toString('latin1'));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const config = {
    mqttUrl: `mqtt://127.0.0.1:${String(port)}`,
    mqttUsername: 'user',
    mqttPassword: 'test',
  };
  transport = new MqttTransport(config, Fastify({ logger: false }).log, 20);
});
afterEach(async () => {
  await transport.stop();
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
});

it('never sends a command later: not from before connecting, nor again after a reconnect', async () => {
  const handlers = { connected: vi.fn(), disconnected: vi.fn(), message: vi.fn() };
  expect(transport.publish(TOPICS.cmdOpen, { n: 'early' })).toBe(false);

  transport.start([TOPICS.status], handlers);
  await vi.waitFor(() => {
    expect(handlers.connected).toHaveBeenCalledTimes(1);
  });
  expect(transport.publish(TOPICS.cmdOpen, { n: 'unconfirmed' })).toBe(true);
  await vi.waitFor(() => {
    expect(published).toHaveLength(1);
  });

  sockets[0]?.destroy();
  await vi.waitFor(() => {
    expect(handlers.connected).toHaveBeenCalledTimes(2);
  });
  expect(handlers.disconnected).toHaveBeenCalledTimes(1);

  // A resent command would arrive before this one.
  expect(transport.publish(TOPICS.cmdOpen, { n: 'new' })).toBe(true);
  await vi.waitFor(() => {
    expect(published.some((packet) => packet.includes('new'))).toBe(true);
  });
  expect(published).toHaveLength(2);
});

it('stops even if the broker never confirms a message', async () => {
  const connected = vi.fn();
  transport.start([TOPICS.status], { connected, disconnected: vi.fn(), message: vi.fn() });
  await vi.waitFor(() => {
    expect(connected).toHaveBeenCalled();
  });
  transport.publish(TOPICS.cmdActive, { active: true });
  await transport.stop();
  expect(transport.publish(TOPICS.cmdActive, { active: true })).toBe(false);
});
