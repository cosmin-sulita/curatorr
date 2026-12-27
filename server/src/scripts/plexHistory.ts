/**
 * Plex history report: how far back the Plex server's play history goes, and what it would add to the year in review.
 * The diary behind that only has what Curatorr saw itself: each movie's last time, and nothing deleted before 1.8.0.
 *
 *   npm run plex-history                                reads config/curatorr.db, a copy of the server's database
 *   npm run plex-history -- --db <file>                 reads another copy
 *   npm run plex-history -- --url http://192.168.1.10:32400  reaches Plex there, when Curatorr's own address for it
 *                                                       only works from its container
 *   npm run plex-history -- --year 2025                 looks at another year's review
 *
 * It asks Plex with the owner's sign-in from the database, which it only sends once the address has answered as the
 * same server. Nothing is changed, in Plex or in the database, and nothing goes anywhere else.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { dayStart, sameViewing, seenEchoes, yearReview, yearToOffer, type DiaryEntry } from '@curatorr/shared';
import { config } from '../config.ts';
import { migrations } from '../db.ts';
import { UpstreamError } from '../http.ts';
import { OWNER_ACCOUNT, PlexServerClient, type PlexPlay } from '../integrations/plex.ts';
import { Store, type ProfileRow } from '../store.ts';
import { identifier, missingFrom, type PlayedMovie } from './plexHistoryDiary.ts';

const { values } = parseArgs({
  options: { db: { type: 'string' }, url: { type: 'string' }, year: { type: 'string' } },
});

function stop(...lines: string[]): never {
  for (const line of lines) console.error(line);
  process.exit(1);
}

const file = values.db
  ? path.resolve(process.env.INIT_CWD ?? process.cwd(), values.db)
  : path.join(config.configDir, 'curatorr.db');
if (!existsSync(file)) {
  stop(
    `No database at ${file}.`,
    "Copy curatorr.db (with its -wal and -shm files) from Curatorr's config folder, or pass --db <file>.",
  );
}
const now = Date.now();
const year = values.year ? Number(values.year) : (yearToOffer(now) ?? new Date(dayStart(now)).getFullYear());
if (!Number.isInteger(year)) stop('--year takes a year, like 2025.');

const db = new DatabaseSync(file, { readOnly: true });
const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
if (version < migrations.length) {
  stop('This database is from an older Curatorr, without what the report compares with. Update Curatorr, then copy it again.');
}
const store = new Store(db);
const plex = store.plexConnection();
if (!plex) stop("This Curatorr isn't connected to Plex, and only Plex keeps such a history.");

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const date = (at: number) => new Date(at).toLocaleDateString('en-GB', { dateStyle: 'long' });
const yearOf = (at: number) => new Date(dayStart(at)).getFullYear();
const span = (plays: PlexPlay[]) => `${date(plays.at(-1)!.at)} to ${date(plays[0]!.at)}`;

/** Everything played on the server, and the movies in Curatorr's libraries there, newest first. */
async function read() {
  const serverUrl = values.url ?? plex!.serverUrl;
  const client = new PlexServerClient(serverUrl, plex!.clientId, plex!.adminToken);
  const { machineId } = await client.identity();
  if (machineId !== plex!.machineId) stop(`${client.baseUrl} is another Plex server than Curatorr's.`);
  const plays = (await client.history()).sort((a, b) => b.at - a.at);
  const sections = new Set((await client.movieLibraries()).map((l) => l.key));
  const items = (await Promise.all(plex!.sectionIds.map((key) => client.movies(key)))).flat();
  return { plays, items, sections };
}

const { plays, items, sections } = await read().catch((err: unknown) => {
  if (!(err instanceof UpstreamError)) throw err;
  // Without a status, nothing answered: the saved address may only work from Curatorr's container.
  return stop(err.message, ...(err.status == null ? ['Pass the address Plex has from here with --url <address>.'] : []));
});

const movies = plays.filter((p) => p.type === 'movie');
console.log(`Plex keeps ${count(plays.length, 'play')}, ${count(movies.length, 'of them a movie', 'of them movies')}.`);
if (!movies.length) stop('Without movies in it, there is nothing to add to the year in review.');
console.log(`  Everything: ${span(plays)}`);
console.log(`  Movies:     ${span(movies)}`);

// A library that's gone was perhaps Curatorr's once. One that's there but wasn't picked has never been.
const elsewhere = (p: PlexPlay) =>
  p.sectionKey != null && sections.has(p.sectionKey) && !plex.sectionIds.includes(p.sectionKey);
const ours = movies.filter((p) => !elsewhere(p));
const identify = identifier(items, store.movies());
const rows = store.profileRows({ includeHidden: true });
const playedBy = (row: ProfileRow, p: PlexPlay) =>
  p.accountId === row.plex_user_id || (Boolean(row.is_admin) && p.accountId === OWNER_ACCOUNT);

for (const row of rows) report(row, ours.filter((p) => playedBy(row, p)));

const strangers = ours.filter((p) => !rows.some((row) => playedBy(row, p)));
const leftOut = [
  ...(movies.length > ours.length ? [`${count(movies.length - ours.length, 'play')} in libraries Curatorr doesn't use`] : []),
  ...(strangers.length ? [`${count(strangers.length, 'play')} by people without a profile`] : []),
];
if (leftOut.length) console.log(`\nLeft out: ${leftOut.join(', ')}.`);
console.log('\nMovies that have left Radarr count as 90 minutes, since Plex no longer tells how long they were.');

function report(row: ProfileRow, theirs: PlexPlay[]) {
  console.log(`\n${row.name}: ${count(theirs.length, 'movie play')}${theirs.length ? `, ${span(theirs)}` : ''}`);
  if (!theirs.length) return;
  const years = Map.groupBy(theirs, (p) => yearOf(p.at));
  console.log(`  By year: ${[...years].reverse().map(([y, of]) => `${y}: ${of.length}`).join(' · ')}`);

  const played = theirs.map(identify);
  const feedback = store.feedback(row.id);
  const echo = seenEchoes(feedback);
  const isEcho = (p: PlayedMovie) => p.movie != null && echo({ movieId: p.movie.id, viewedAt: p.entry.at });

  // What Curatorr knows of anyway tells whether the history is whole, and whether these plays are theirs at all.
  const oldest = theirs.at(-1)!.at;
  const last = store.watchHistory(row.id).filter((w) => w.viewedAt != null && !echo(w));
  const since = last.filter((w) => w.viewedAt! >= oldest);
  const inHistory = since.filter((w) => played.some((p) => p.movie?.id === w.movieId && sameViewing(p.entry.at, w.viewedAt!)));
  console.log(`  Last watches Curatorr knows of since then: ${since.length}, in the history: ${inHistory.length}`);
  if (last.length > since.length) {
    console.log(`  Last watches from before it begins: ${last.length - since.length}`);
  }
  const marks = feedback.filter((e) => e.kind === 'seen' && e.serverSynced).length;
  if (marks) {
    const copies = played.filter(isEcho).length;
    console.log(`  "Seen it" marks passed on to Plex: ${marks}, in the history: ${copies} (left out below, as they aren't watches)`);
  }

  const diary = store.diary(row.id);
  const missing = missingFrom(diary, played.filter((p) => !isEcho(p)));
  const review = (entries: DiaryEntry[]) => {
    const r = yearReview(year, entries, { others: [], loved: new Set(), diarySince: null, now });
    return { movies: r.movies, hours: Math.round(r.minutes / 60) };
  };
  const before = review(diary);
  const after = review([...diary, ...missing.map((p) => p.entry)]);
  console.log(`  ${year} in review: ${before.movies} → ${count(after.movies, 'movie')}, ${before.hours} → ${count(after.hours, 'hour')}`);

  const added = missing.filter((p) => yearOf(p.entry.at) === year);
  if (!added.length) return;
  const inDiary = new Set(diary.filter((e) => yearOf(e.at) === year).map((e) => e.tmdbId));
  const again = added.filter((p) => inDiary.has(p.entry.tmdbId)).length;
  const others = added.filter((p) => !inDiary.has(p.entry.tmdbId));
  const at = (where: PlayedMovie['where']) => others.filter((p) => p.where === where);
  const gone = at('gone');
  const undated = gone.filter((p) => p.entry.movie.year == null).length;
  const parts = [
    [again, 'of movies already in it'],
    [at('library').length, 'of other movies in Radarr'],
    [at('plex').length, 'of movies in Plex but no longer in Radarr'],
    [gone.length, `of movies no longer in Plex${undated ? ` (${undated} without a release date to tell them by)` : ''}`],
  ] as const;
  console.log(`    It would add ${count(added.length, 'viewing')}:`);
  for (const [n, what] of parts) if (n) console.log(`      ${String(n).padStart(4)} ${what}`);
}
