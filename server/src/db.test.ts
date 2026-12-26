import { chmodSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from './db.ts';
import { tempDir } from './testing.ts';

// Windows has no POSIX modes; CI runs these on Linux.
const posix = process.platform !== 'win32';

describe('the database file', () => {
  /** The permission bits of the database and the -wal and -shm files SQLite keeps beside it while it's open. */
  const modes = (dir: string) =>
    ['test.db', 'test.db-wal', 'test.db-shm'].map((f) => (statSync(path.join(dir, f)).mode & 0o777).toString(8));

  it.skipIf(!posix)("is readable by Curatorr's user only, with its -wal and -shm files", () => {
    using folder = tempDir('db');
    using db = openDb(folder.dir, 'test.db');
    db.exec('CREATE TABLE IF NOT EXISTS probe (x); INSERT INTO probe VALUES (1)');
    expect(modes(folder.dir)).toEqual(['600', '600', '600']);
  });

  it.skipIf(!posix)('makes a database others could read private when Curatorr opens it', () => {
    using folder = tempDir('db');
    openDb(folder.dir, 'test.db').close();
    chmodSync(path.join(folder.dir, 'test.db'), 0o644);
    using db = openDb(folder.dir, 'test.db');
    db.exec('CREATE TABLE IF NOT EXISTS probe (x); INSERT INTO probe VALUES (1)');
    expect(modes(folder.dir)).toEqual(['600', '600', '600']);
  });
});
