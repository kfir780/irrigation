// Backup entry point: `node dist/backup.js`, run daily by a systemd timer on the Pi (README).
import { systemClock } from './clock.js';
import { ConfigError, loadBackupConfig } from './config.js';
import { DatabaseBackup } from './db/backup.js';

async function main(): Promise<void> {
  const config = loadBackupConfig(process.env);
  const { file, deleted } = await new DatabaseBackup(
    config.dbPath,
    config.backupDir,
    systemClock,
  ).run();
  process.stdout.write(`Backup written: ${file}\n`);
  for (const name of deleted) process.stdout.write(`Old backup deleted: ${name}\n`);
}

main().catch((error: unknown) => {
  const message =
    error instanceof ConfigError
      ? error.message
      : `Backup failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
