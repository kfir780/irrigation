import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TOPICS } from '@irrigation/contract';
import { expect, it } from 'vitest';
import { DEVICE_TOPICS } from './gateway.js';

// The broker on the Pi allows each user only its own topics (docker/mosquitto/start.sh). A shell
// script cannot import the contract, so this checks that the two lists agree: the broker drops a
// message on a topic missing from the ACL without telling the sender.

const START_SCRIPT = fileURLToPath(
  new URL('../../../../docker/mosquitto/start.sh', import.meta.url),
);

interface UserAcl {
  read: string[];
  write: string[];
}

/** The ACL written by start.sh, by the shell variable that holds each user's name. */
function readAcl(): Record<string, UserAcl> {
  const script = readFileSync(START_SCRIPT, 'utf8');
  const block = /<<ACL\n([\s\S]*?)\nACL\n/.exec(script)?.[1];
  if (block === undefined) throw new Error('No ACL block in start.sh');
  const users: Record<string, UserAcl> = {};
  let current: UserAcl | undefined;
  for (const line of block.split('\n').map((text) => text.trim())) {
    const user = /^user \$(\w+)$/.exec(line);
    const topic = /^topic (read|write) (\S+)$/.exec(line);
    if (user?.[1] !== undefined) {
      current = { read: [], write: [] };
      users[user[1]] = current;
    } else if (topic?.[1] !== undefined && topic[2] !== undefined && current) {
      current[topic[1] === 'read' ? 'read' : 'write'].push(topic[2]);
    } else if (line !== '') {
      throw new Error(`Unexpected line in the ACL: ${line}`);
    }
  }
  return users;
}

const fromDevice = DEVICE_TOPICS.map(({ topic }) => topic).sort();
const toDevice = Object.values(TOPICS)
  .map(({ topic }) => topic)
  .filter((topic) => !fromDevice.includes(topic))
  .sort();

it('lets the backend send every command and read everything the ESP32 reports', () => {
  const { MQTT_BACKEND_USERNAME: backend } = readAcl();
  expect({ read: backend?.read.sort(), write: backend?.write.sort() }).toEqual({
    read: fromDevice,
    write: toDevice,
  });
});

it('lets the ESP32 read every command and report, but never send a command', () => {
  const { MQTT_ESP32_USERNAME: esp32 } = readAcl();
  expect({ read: esp32?.read.sort(), write: esp32?.write.sort() }).toEqual({
    read: toDevice,
    write: fromDevice,
  });
});

it('has only these two users', () => {
  expect(Object.keys(readAcl()).sort()).toEqual(['MQTT_BACKEND_USERNAME', 'MQTT_ESP32_USERNAME']);
});
