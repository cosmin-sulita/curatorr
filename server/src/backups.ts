// Copies of the database in config/backups: one before an update changes it, and one a week.
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { DB } from './db.js';
import type { Store } from './store.js';

const DAY = 24 * 60 * 60 * 1000;
/** How often a backup is made while nothing updates the database. */
const EVERY_MS = 7 * DAY;
/** How often that's checked. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** How many are kept, of both kinds. */
const KEEP = 3;

/** curatorr-<day>-v<database version>.db: anything else in the folder isn't ours to delete. */
const NAME = /^curatorr-(\d{4})-(\d\d)-(\d\d)-v\d+\.db$/;
/** A copy still being written, or cut short. */
const PARTIAL = '.partial';

const folder = (configDir: string) => path.join(configDir, 'backups');

/** The backups in the config folder, newest first. */
export function backupFiles(configDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder(configDir));
  } catch {
    return []; // None made yet.
  }
  return names
    .filter((name) => NAME.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => path.join(folder(configDir), name));
}

/** Copies the database into the backups folder, in place of the same day's copy, and lets the oldest go. */
export function backUp(db: DB, configDir: string, now = Date.now()) {
  const dir = folder(configDir);
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (name.endsWith(PARTIAL) && NAME.test(name.slice(0, -PARTIAL.length))) rmSync(path.join(dir, name));
  }
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const file = path.join(dir, `curatorr-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-v${version}.db`);
  const partial = file + PARTIAL;
  try {
    // Made empty first, since it holds the same tokens as the database: SQLite would let others read a file it makes.
    const fd = openSync(partial, 'wx', 0o600);
    try {
      db.prepare('VACUUM INTO ?').run(partial);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(partial, file);
  } catch (err) {
    rmSync(partial, { force: true });
    throw err;
  }
  for (const old of backupFiles(configDir).slice(KEEP)) rmSync(old);
  return file;
}

/** Makes the week's backup when the newest is a week old, or from a future that a wrong clock made up. */
export function backUpIfDue(store: Store, configDir: string, log: FastifyBaseLogger, now = Date.now()) {
  if (!store.get('setupComplete')) return;
  const [newest] = backupFiles(configDir);
  if (newest) {
    const [, year, month, day] = NAME.exec(path.basename(newest))!;
    const age = now - new Date(Number(year), Number(month) - 1, Number(day)).getTime();
    if (age >= 0 && age < EVERY_MS) return;
  }
  try {
    log.info({ file: backUp(store.db, configDir, now) }, 'backed up the database');
  } catch (err) {
    log.warn({ err }, 'could not back up the database');
  }
}

/** Checks at once, then every 6 hours, whether the week's backup is due. The timer doesn't keep the process alive. */
export function scheduleBackups(store: Store, configDir: string, log: FastifyBaseLogger) {
  const tick = () => backUpIfDue(store, configDir, log);
  tick();
  const timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
