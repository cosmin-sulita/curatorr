// Helpers for the server's tests: temporary apps and stores, fake upstream servers, and cookies. What has to be closed
// or removed goes by itself at the end of a test that takes it with `using` (`await using` for apps and servers).
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { movieMaker, type MovieFields } from '@curatorr/shared/testing';
import type { FastifyBaseLogger, LightMyRequestResponse } from 'fastify';
import { buildApp } from './app.ts';
import { migrations, openDb } from './db.ts';
import { PLEX_HOSTS } from './integrations/plex.ts';
import { Store, type StoredMovie } from './store.ts';

export type App = Awaited<ReturnType<typeof buildApp>>['app'];

// Nothing answers there. A test that needs plex.tv points these at a fake server: waiting for the real one would leave
// it to Plex whether the tests finish in time.
Object.assign(PLEX_HOSTS, { tv: 'http://127.0.0.1:9', discover: 'http://127.0.0.1:9' });

const noop = () => {};

/** A logger that says nothing, for services called outside an app. */
export const silentLog: FastifyBaseLogger = {
  level: 'silent',
  fatal: noop,
  error: noop,
  warn: noop,
  info: noop,
  debug: noop,
  trace: noop,
  silent: noop,
  child: () => silentLog,
};

/** A new temporary folder, and how to remove it. */
export function tempDir(name: string) {
  const dir = mkdtempSync(path.join(tmpdir(), `curatorr-${name}-`));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  return { dir, remove, [Symbol.dispose]: remove };
}

/** Creates `curatorr.db` in `dir` as the first `version` migrations leave it, closed again after `fill`. */
export function oldDatabase(dir: string, version: number, fill: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(path.join(dir, 'curatorr.db'));
  for (const sql of migrations.slice(0, version)) db.exec(sql);
  db.exec(`PRAGMA user_version = ${version}`);
  fill(db);
  db.close();
}

/** An app on a temporary folder: the demo unless `demo: false`. `close` stops it and removes the folder. */
export async function tempApp(name: string, opts: { demo?: boolean; onRoute?: (method: string, url: string) => void } = {}) {
  const { dir, remove } = tempDir(name);
  const built = await buildApp({ configDir: dir, demo: opts.demo ?? true, logger: false, onRoute: opts.onRoute });
  const close = async () => {
    await built.app.close();
    remove();
  };
  return { ...built, dir, close, [Symbol.asyncDispose]: close };
}

/** A store on a temporary folder, outside any app. `close` closes it and removes the folder. */
export function tempStore(name: string, opts: { demo?: boolean } = {}) {
  const { dir, remove } = tempDir(name);
  const db = openDb(dir, 'curatorr.db');
  const close = () => {
    db.close();
    remove();
  };
  return { store: new Store(db, opts.demo ?? false), db, dir, close, [Symbol.dispose]: close };
}

/** Starts `server` on a free local port, and returns its address. */
export async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A fake upstream server on a free local port: its address, and how to stop it. */
export async function fakeServer(handler: RequestListener) {
  const server = createServer(handler);
  const base = await listen(server);
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { server, base, close, [Symbol.asyncDispose]: close };
}

/** The first cookie a response set, as a Cookie header. */
export const cookieOf = (res: LightMyRequestResponse) => String(res.headers['set-cookie']).split(';')[0]!;

/** A device's cookies after a response, as a Cookie header: what it set (or cleared), over what the device had. */
export function cookiesOf(res: LightMyRequestResponse, before = '') {
  const split = (pair: string) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)] as const;
  const jar = new Map(before ? before.split('; ').map(split) : []);
  for (const c of [res.headers['set-cookie'] ?? []].flat()) {
    const [name, value] = split(String(c).split(';')[0]!);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

/** The cookie of an administrator signed in to Settings on this device, as `id` on the media server. */
export const adminCookie = (app: Pick<App, 'signCookie'>, id: string | number) =>
  `curatorr_admin=${encodeURIComponent(app.signCookie(`${id}.${Date.now()}`))}`;

type StoredFields = MovieFields & Partial<Pick<StoredMovie, 'posterPath' | 'fanartPath'>>;

/**
 * Makes stored movies as shared's `movieMaker` makes movies, with no pictures and nothing on a media server unless
 * `defaults` or a call's fields say so.
 */
export function storedMovieMaker(defaults: StoredFields = {}) {
  const { posterPath = null, fanartPath = null, ...movieDefaults } = defaults;
  const movie = movieMaker({ posterUrl: null, fanartUrl: null, plexRatingKey: null, ...movieDefaults });
  return ({ posterPath: p = posterPath, fanartPath: f = fanartPath, ...fields }: StoredFields = {}): StoredMovie => ({
    ...movie(fields),
    posterPath: p,
    fanartPath: f,
  });
}
