import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backUp, backUpIfDue, backupFiles } from './backups.ts';
import { migrations, openDb, transaction, type DB } from './db.ts';
import { Store } from './store.ts';
import { oldDatabase, silentLog, tempDir } from './testing.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Noon on a day of October 2026, local time. */
const october = (day: number) => new Date(2026, 9, day, 12).getTime();

let dir: string;
let remove: () => void;
const opened: DB[] = [];

beforeEach(() => ({ dir, remove } = tempDir('backups')));
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  remove();
});

const open = (log = silentLog) => {
  const db = openDb(dir, 'curatorr.db', { backups: true, log });
  opened.push(db);
  return db;
};
const rows = <T>(db: DB, sql: string) => db.prepare(sql).all().map((row) => ({ ...(row as object) }) as T);
const versionOf = (db: DB) => rows<{ v: number }>(db, VERSION)[0]!.v;
/** Reads a backup, or any database file, and closes it. */
const read = <T>(file: string, sql: string) => {
  using db = new DatabaseSync(file, { readOnly: true });
  return rows<T>(db, sql);
};
const warnings = () => {
  const warn = vi.fn();
  return { log: { ...silentLog, warn }, warn };
};

/** A profile that marked a movie, in any version's database. */
const fill = (db: DB) =>
  db.exec(`
    INSERT INTO settings VALUES ('setupComplete', 'true');
    INSERT INTO movies (id, tmdb_id, title, synced_at) VALUES (7, 949, 'Heat', 1);
    INSERT INTO profiles (id, name) VALUES (1, 'Alex');
    INSERT INTO feedback (id, profile_id, movie_id, kind, created_at) VALUES (5, 1, 7, 'never', 1000);
    INSERT INTO watched VALUES (1, 7, 2000);
  `);

const MARKS = `SELECT p.name, m.title, f.kind, f.created_at AS at, w.viewed_at AS viewed
  FROM feedback f JOIN profiles p ON p.id = f.profile_id JOIN movies m ON m.id = f.movie_id
  JOIN watched w ON w.profile_id = p.id AND w.movie_id = m.id`;
const VERSION = 'SELECT user_version AS v FROM pragma_user_version';

describe('updating an older database', () => {
  const versions = Array.from({ length: migrations.length - 1 }, (_, i) => i + 1);

  it.each(versions)('keeps what version %i held, and backs it up first', (version) => {
    oldDatabase(dir, version, fill);
    const db = open();
    const marks = [{ name: 'Alex', title: 'Heat', kind: 'never', at: 1000, viewed: 2000 }];
    expect(rows(db, MARKS)).toEqual(marks);
    expect(versionOf(db)).toBe(migrations.length);
    // From v12 on, marks are saved with it.
    if (version < 12) expect(rows(db, 'SELECT tmdb_id FROM feedback')).toEqual([{ tmdb_id: 949 }]);
    // None of them came from "Which have you seen?" (v17).
    expect(rows(db, 'SELECT long_ago FROM feedback')).toEqual([{ long_ago: 0 }]);

    const [backup, ...others] = backupFiles(dir);
    expect(others).toEqual([]);
    expect(path.basename(backup!)).toMatch(new RegExp(`^curatorr-\\d{4}-\\d\\d-\\d\\d-v${version}\\.db$`));
    expect(read(backup!, VERSION)).toEqual([{ v: version }]);
    expect(read(backup!, MARKS)).toEqual(marks);
  });

  it('makes no backup of a new database, or of one that is up to date', () => {
    open().close();
    opened.pop();
    open();
    expect(existsSync(path.join(dir, 'backups'))).toBe(false);
  });

  it('goes on with a warning when the backup fails', () => {
    oldDatabase(dir, 1, fill);
    writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
    const { log, warn } = warnings();
    expect(versionOf(open(log))).toBe(migrations.length);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('opens a database from a newer Curatorr, with a warning', () => {
    open().exec('PRAGMA user_version = 999');
    opened.pop()!.close();
    const { log, warn } = warnings();
    expect(versionOf(open(log))).toBe(999);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('backups', () => {
  it('come once a week, once setup is done', () => {
    const store = new Store(open());
    backUpIfDue(store, dir, silentLog, october(1));
    expect(backupFiles(dir)).toEqual([]);

    store.set('setupComplete', true);
    for (let day = 1; day <= 16; day++) backUpIfDue(store, dir, silentLog, october(day));
    const dates = backupFiles(dir).map((f) => path.basename(f).slice('curatorr-'.length, -`-v${migrations.length}.db`.length));
    expect(dates).toEqual(['2026-10-15', '2026-10-08', '2026-10-01']);
  });

  it('are due again when the newest is from the future, as after a wrong clock', () => {
    const store = new Store(open());
    store.set('setupComplete', true);
    backUp(store.db, dir, october(1) + 400 * DAY);
    backUpIfDue(store, dir, silentLog, october(1));
    expect(backupFiles(dir)).toHaveLength(2);
  });

  it('keep the three newest, and leave other files in the folder alone', () => {
    const db = open();
    mkdirSync(path.join(dir, 'backups'));
    writeFileSync(path.join(dir, 'backups', 'mine.db'), '');
    // Cut short by a power cut.
    writeFileSync(path.join(dir, 'backups', 'curatorr-2026-09-01-v9.db.partial'), '');
    // An update's backup beside the week's, on the same day.
    db.exec('PRAGMA user_version = 9');
    backUp(db, dir, october(8));
    db.exec('PRAGMA user_version = 10');
    for (const day of [8, 1, 15, 22]) backUp(db, dir, october(day));
    expect(readdirSync(path.join(dir, 'backups')).sort()).toEqual([
      'curatorr-2026-10-08-v10.db',
      'curatorr-2026-10-15-v10.db',
      'curatorr-2026-10-22-v10.db',
      'mine.db',
    ]);
  });

  it("replace the same day's", () => {
    const db = open();
    backUp(db, dir, october(1));
    db.exec("INSERT INTO settings VALUES ('later', '1')");
    backUp(db, dir, october(1));
    const [backup, ...others] = backupFiles(dir);
    expect(others).toEqual([]);
    expect(read(backup!, "SELECT value FROM settings WHERE key = 'later'")).toEqual([{ value: '1' }]);
  });

  // Windows has no POSIX modes; CI runs this on Linux.
  it.skipIf(process.platform === 'win32')("are readable by Curatorr's user only", () => {
    backUp(open(), dir, october(1));
    expect((statSync(backupFiles(dir)[0]!).mode & 0o777).toString(8)).toBe('600');
  });

  it('only warn when they fail', () => {
    const store = new Store(open());
    store.set('setupComplete', true);
    writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
    const { log, warn } = warnings();
    backUpIfDue(store, dir, log, october(1));
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('transaction', () => {
  it('throws the error that ended it, also when SQLite has rolled back already, as on a full disk', () => {
    const db = open();
    const fail = () =>
      transaction(db, () => {
        db.exec('ROLLBACK');
        throw new Error('database or disk is full');
      });
    expect(fail).toThrow('database or disk is full');
    expect(transaction(db, () => 'works again')).toBe('works again');
  });
});
