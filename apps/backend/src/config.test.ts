import { describe, expect, it } from 'vitest';
import { ConfigError, loadBackupConfig, loadConfig } from './config.js';

/** The variables without a default. */
const required = {
  DB_PATH: './data/test.db',
  MQTT_URL: 'mqtt://localhost:1883',
  MQTT_USERNAME: 'user',
  MQTT_PASSWORD: 'test',
  CLOCK_SYNC_FILE: '/run/systemd/timesync/synchronized',
};
const requiredConfig = {
  dbPath: './data/test.db',
  mqttUrl: 'mqtt://localhost:1883',
  mqttUsername: 'user',
  mqttPassword: 'test',
  clockSyncFile: '/run/systemd/timesync/synchronized',
};

describe('loadConfig', () => {
  it('uses defaults when only the required variables are set', () => {
    expect(loadConfig(required)).toEqual({
      port: 8080,
      host: '0.0.0.0',
      logLevel: 'info',
      ...requiredConfig,
    });
  });

  it('reads PORT, HOST and LOG_LEVEL', () => {
    expect(
      loadConfig({ ...required, PORT: '3000', HOST: '127.0.0.1', LOG_LEVEL: 'debug' }),
    ).toEqual({
      port: 3000,
      host: '127.0.0.1',
      logLevel: 'debug',
      ...requiredConfig,
    });
  });

  it('ignores unrelated environment variables', () => {
    expect(loadConfig({ ...required, PATH: '/usr/bin', HOME: '/root' }).port).toBe(8080);
  });

  it.each(['0', '65536', '80.5', '1e3', ' 80', 'abc', ''])('rejects PORT %j', (PORT) => {
    expect(() => loadConfig({ ...required, PORT })).toThrow(ConfigError);
  });

  it('accepts the PORT boundaries', () => {
    expect(loadConfig({ ...required, PORT: '1' }).port).toBe(1);
    expect(loadConfig({ ...required, PORT: '65535' }).port).toBe(65_535);
  });

  it('rejects an unknown LOG_LEVEL and an empty HOST', () => {
    expect(() => loadConfig({ ...required, LOG_LEVEL: 'verbose' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...required, HOST: '' })).toThrow(ConfigError);
  });

  it.each(Object.keys(required))('requires %s', (name) => {
    expect(() => loadConfig({ ...required, [name]: undefined })).toThrow(name);
    expect(() => loadConfig({ ...required, [name]: '' })).toThrow(name);
  });

  it('rejects an MQTT_URL that is not an MQTT address', () => {
    expect(() => loadConfig({ ...required, MQTT_URL: 'http://localhost:1883' })).toThrow(
      'MQTT_URL',
    );
    expect(() => loadConfig({ ...required, MQTT_URL: 'localhost:1883' })).toThrow('MQTT_URL');
  });

  it('turns the clock check off only for CLOCK_SYNC_FILE=none', () => {
    expect(loadConfig({ ...required, CLOCK_SYNC_FILE: 'none' }).clockSyncFile).toBeUndefined();
    for (const CLOCK_SYNC_FILE of ['None', 'false', 'synchronized']) {
      expect(() => loadConfig({ ...required, CLOCK_SYNC_FILE })).toThrow('CLOCK_SYNC_FILE');
    }
  });

  it('reads an absolute WEB_DIST_DIR, and rejects a relative one', () => {
    expect(loadConfig(required).webDistDir).toBeUndefined();
    expect(loadConfig({ ...required, WEB_DIST_DIR: '/app/web' }).webDistDir).toBe('/app/web');
    expect(() => loadConfig({ ...required, WEB_DIST_DIR: 'web/dist' })).toThrow('WEB_DIST_DIR');
    expect(() => loadConfig({ ...required, WEB_DIST_DIR: '' })).toThrow('WEB_DIST_DIR');
  });

  it('lists every invalid variable in one clear message', () => {
    let caught: unknown;
    try {
      loadConfig({ ...required, PORT: 'abc', LOG_LEVEL: 'verbose' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const message = (caught as ConfigError).message;
    expect(message).toMatch(/^Invalid configuration:/);
    expect(message).toContain('PORT');
    expect(message).toContain('LOG_LEVEL');
  });
});

describe('loadBackupConfig', () => {
  it('reads DB_PATH and an absolute BACKUP_DIR', () => {
    expect(loadBackupConfig({ DB_PATH: '/data/irrigation.db', BACKUP_DIR: '/backups' })).toEqual({
      dbPath: '/data/irrigation.db',
      backupDir: '/backups',
    });
  });

  it('requires both, and BACKUP_DIR absolute', () => {
    expect(() => loadBackupConfig({ BACKUP_DIR: '/backups' })).toThrow('DB_PATH');
    expect(() => loadBackupConfig({ DB_PATH: '/data/irrigation.db' })).toThrow('BACKUP_DIR');
    expect(() =>
      loadBackupConfig({ DB_PATH: '/data/irrigation.db', BACKUP_DIR: 'backups' }),
    ).toThrow(ConfigError);
  });
});
