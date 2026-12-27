/**
 * Ranking report: replays a real database's watch history through the working copy's ranking, so
 * changes to it are measured rather than tuned by feel.
 *
 *   npm run eval                        reads config/curatorr.db, a copy of the server's database
 *   npm run eval -- --db <file>         reads another copy
 *   npm run eval -- --profile 1         only that profile
 *   npm run eval -- --split 2026-03-01  reports watches before and from a date separately
 *   npm run eval -- --save run.json     keeps each watch's result, to compare a later run with
 *   npm run eval -- --compare run.json  compares with a saved run, watch by watch, with 95% intervals
 *   npm run eval -- --evenings 30       how many evenings the staleness check simulates
 *   npm run eval -- --like heat         explains one movie's "Something like…" list: what each pick shares with it
 *   npm run eval -- --weights taste=0   weighs parts of the picks' score differently (0 leaves one out), to compare
 *   npm run eval -- --parts             what each part of the score does: its spread, its signal, how often it decides
 *   npm run eval -- --watch heat        replays each evening the profile watched a movie: its questions, their top 12
 *
 * Each watch is replayed on the evening it happened: the library as it was (by when each file arrived,
 * or Radarr's added date in copies from before that was stored), the earlier watches, requests and
 * feedback, and the questions the wizard would have offered. Where
 * the watched movie ranks says how likely the profile was to accept the pick. Watches predate
 * Curatorr, so this rewards existing habits; read it together with the staleness check. A "Seen it"
 * that Curatorr marked watched on the media server comes back as a watch, but isn't one, so it isn't replayed.
 * Nothing from after the choice counts: not the picks passed over that evening, nor a newer file of the watched
 * movie (evalReplay.ts).
 *
 * "Something like…" has no watches to replay, so the report checks its lists from every movie a profile
 * watched instead: how many picks share a genre or a theme with the movie, and whether a few movies crowd
 * the top of every list.
 *
 * The database is only read, and never its settings table (it holds tokens): settings are taken at
 * their defaults, watched movies left out and requests favoured.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import {
  JUST_ARRIVED,
  MAX_RESULTS,
  MIN_RESULTS,
  NO_PREFERENCE,
  SCORE_PARTS,
  allowedFor,
  arrivalTime,
  fold,
  genreById,
  isSurprise,
  isVerdict,
  libraryIndex,
  matchesCriteria,
  matchesShelf,
  moodById,
  qualityScore,
  rankMovies,
  rankSimilar,
  seasonById,
  seenEchoes,
  surpriseOrder,
  tagMovie,
  tagStrength,
  themeById,
  topRanked,
  wizardOptions,
  type Criteria,
  type FeedbackEvent,
  type FeedbackKind,
  type MediaServer,
  type Movie,
  type RankedMovie,
  type ScorePart,
  type ScoreParts,
  type Signature,
} from '@curatorr/shared';
import { config } from '../config.ts';
import { picking, type Picking, type ProfileData } from '../services/recommend.ts';
import { idKeys, readMovies } from '../store.ts';
import { feedbackBefore, libraryBefore } from './evalReplay.ts';
import { beats, bootstrapMeans, margin, mean, quantile, resultOf, sd, type Result } from './evalStats.ts';

const { values } = parseArgs({
  options: {
    db: { type: 'string' },
    profile: { type: 'string' },
    split: { type: 'string' },
    save: { type: 'string' },
    compare: { type: 'string' },
    evenings: { type: 'string', default: '60' },
    like: { type: 'string' },
    weights: { type: 'string' },
    parts: { type: 'boolean' },
    watch: { type: 'string' },
  },
});

const cwd = process.env.INIT_CWD ?? process.cwd();
const file = values.db ? path.resolve(cwd, values.db) : path.join(config.configDir, 'curatorr.db');
if (!existsSync(file)) {
  console.error(`No database at ${file}.`);
  console.error("Copy curatorr.db (with its -wal and -shm files) from Curatorr's config folder, or pass --db <file>.");
  process.exit(1);
}

const DAY = 24 * 60 * 60 * 1000;
/** Watches this soon after the library's first movie are left out: the library was still filling up. */
const SETTLING = 7 * DAY;
/** A watch of a movie added this recently counts as a fresh arrival rather than the backlog. */
const FRESH = 30 * DAY;
/** Profiles with fewer replayable watches than this are skipped. */
const MIN_WATCHES = 20;
const EVENINGS = Number(values.evenings) || 60;
/** How strongly a movie is tagged (`tagStrength`) to be a clear example of a theme or mood, not a borderline one. */
const CLEAR = 2 / 3;

/** `--weights taste=0,arrival=2`: each named part of the picks' score times its weight; the others as they are. */
const weights = new Map(
  (values.weights ?? '')
    .split(',')
    .filter(Boolean)
    .map((pair) => {
      const [, part, weight] = /^(\w+)=(-?\d+(?:\.\d+)?)$/.exec(pair.trim()) ?? [];
      if (!part || !(SCORE_PARTS as readonly string[]).includes(part)) {
        console.error(`--weights takes part=weight pairs, the parts being ${SCORE_PARTS.join(', ')}.`);
        process.exit(1);
      }
      return [part as ScorePart, Number(weight)] as const;
    }),
);

// ---------------------------------------------------------------------------
// The database, read once
// ---------------------------------------------------------------------------

const db = new DatabaseSync(file, { readOnly: true });
const all = <T>(sql: string) => db.prepare(sql).all() as unknown as T[];
// Tagged by the working copy's vocabulary, as the server does at startup.
const movies: Movie[] = readMovies(db).map((m) => ({ ...m, ...tagMovie(m) }));
/** A copy may come from an older version: what its tables hold. */
const columns = (table: string) => new Set(all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name));
const profiles = all<{
  id: number;
  name: string;
  restriction_profile: string | null;
  jellyfin_user_id: string | null;
  available_at: number | null;
}>(
  // Before v14 only Jellyfin profiles had a list of what they can open, read along with their history.
  `SELECT id, name, restriction_profile, jellyfin_user_id,
     ${columns('profiles').has('available_at') ? 'available_at' : 'iif(jellyfin_user_id IS NULL, NULL, watched_synced_at) AS available_at'}
   FROM profiles
   WHERE hidden = 0 ${columns('profiles').has('gone_at') ? 'AND gone_at IS NULL' : ''} ORDER BY is_admin DESC, name`,
);
const watched = all<{ profile_id: number; movie_id: number; viewed_at: number | null }>(
  'SELECT profile_id, movie_id, viewed_at FROM watched',
);
const feedback = all<{
  profile_id: number;
  movie_id: number;
  kind: FeedbackKind;
  created_at: number;
  plex_synced: number;
  long_ago: number;
}>(
  `SELECT profile_id, movie_id, kind, created_at, plex_synced,
     ${columns('feedback').has('long_ago') ? 'long_ago' : '0 AS long_ago'} FROM feedback`,
);
const requests = all<{ profile_id: number; movie_id: number; requested_at: number | null }>(
  'SELECT profile_id, movie_id, requested_at FROM requests',
);
const watchlist = all<{ profile_id: number; movie_id: number; added_at: number | null }>(
  `SELECT profile_id, movie_id, ${columns('watchlist').has('added_at') ? 'added_at' : 'NULL AS added_at'} FROM watchlist`,
);
/** What each profile can open, as of the copy (no history is kept of it). */
const available = columns('available').size
  ? all<{ profile_id: number; key: string }>('SELECT profile_id, key FROM available')
  : [];
db.close();

const movieById = new Map(movies.map((m) => [m.id, m]));
const toEvent = (f: (typeof feedback)[number]): FeedbackEvent => ({
  movieId: f.movie_id,
  kind: f.kind,
  createdAt: f.created_at,
  serverSynced: Boolean(f.plex_synced),
  longAgo: Boolean(f.long_ago),
});
const marksOf = (profileId: number) => feedback.filter((f) => f.profile_id === profileId).map(toEvent);
const arrived = (m: Movie) => arrivalTime(m) ?? 0;
const libraryStart = Math.min(...movies.map(arrived).filter((t) => t > 0));
/** When the copy was taken, roughly: its latest activity. */
const copiedAt = Math.max(
  ...movies.map(arrived),
  ...watched.map((w) => w.viewed_at ?? 0),
  ...feedback.map((f) => f.created_at),
  ...requests.map((r) => r.requested_at ?? 0),
);
/** 9 pm on the evening after the copy. */
const nextEvening = (() => {
  const d = new Date(copiedAt);
  d.setHours(21, 0, 0, 0);
  return d.getTime() > copiedAt ? d.getTime() : d.getTime() + DAY;
})();

/** The media server the copy was matched to, as the server reads it from its settings (which eval never reads). */
const server: MediaServer | null = movies.some((m) => m.jellyfinId)
  ? 'jellyfin'
  : movies.some((m) => m.plexRatingKey)
    ? 'plex'
    : null;

/** The movies a profile can open, as the server works them out (`availableMovies`). */
function availableFor(profile: (typeof profiles)[number]): Set<number> | null {
  if (profile.available_at == null) return profile.jellyfin_user_id != null ? new Set() : null;
  const keys = new Set(available.filter((a) => a.profile_id === profile.id).map((a) => a.key));
  return new Set(movies.flatMap((m) => (idKeys(m).some((k) => keys.has(k)) ? [m.id] : [])));
}

/**
 * A profile as it stood at `at`, or as it stood for the question that led to its `replayed` movie. Watchlist entries
 * count from when Curatorr first saw them there; ones from before it dated them, from the copy on. What a profile can
 * open is as of the copy.
 */
function dataAt(profileId: number, at: number, extraFeedback: FeedbackEvent[] = [], replayed?: number): ProfileData {
  const profile = profiles.find((p) => p.id === profileId)!;
  return {
    profileId,
    name: profile.name,
    restriction: profile.restriction_profile,
    movies: libraryBefore(movies, at, replayed),
    watched: watched
      .filter((w) => w.profile_id === profileId && (w.viewed_at ?? 0) < at)
      .map((w) => ({ movieId: w.movie_id, viewedAt: w.viewed_at })),
    feedback: [...feedbackBefore(marksOf(profileId), at, replayed != null), ...extraFeedback],
    watchlist: new Set(
      watchlist.filter((w) => w.profile_id === profileId && (w.added_at ?? copiedAt) <= at).map((w) => w.movie_id),
    ),
    requested: new Set(requests.filter((r) => r.profile_id === profileId && (r.requested_at ?? 0) <= at).map((r) => r.movie_id)),
    // Not replayed: Curatorr doesn't keep when a genre was ruled out, and it would hide what they watched before.
    ruledOut: new Set(),
    server,
    available: availableFor(profile),
    includeWatched: false,
    boostRequests: true,
    watchAgain: true,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const pct = (x: number, digits = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(digits)}%` : '–');
const num = (x: number, digits = 3) => (Number.isFinite(x) ? x.toFixed(digits) : '–');
const signed = (x: number, digits = 3) => `${x >= 0 ? '+' : ''}${x.toFixed(digits)}`;
const name = (m: Movie) => (m.year ? `${m.title} (${m.year})` : m.title);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const noImage = () => null;
function heading(text: string) {
  console.log(`\n${text}`);
}

/** Every answer path the wizard offers, weighted as if each offered answer (and "any") were equally likely. */
function wizardPaths(p: Picking): { c: Criteria; weight: number; skipped: string[] }[] {
  const facet = { image: noImage, sagaStarters: p.ctx.sagas?.starters };
  const choices = (res: ReturnType<typeof wizardOptions>, any: boolean) => {
    const ids: (string | null)[] = res.options.map((o) => (o.id === NO_PREFERENCE ? null : o.id));
    if (any) ids.push(null);
    return res.skip ? [{ id: null, w: 1 }] : ids.map((id) => ({ id, w: 1 / ids.length }));
  };
  const genres = wizardOptions(p.eligible, 'genre', {}, facet).options;
  const out = [{ c: {}, weight: 1 / (genres.length + 1), skipped: [] as string[] }];
  for (const g of genres) {
    const themeRes = wizardOptions(p.eligible, 'theme', { genre: g.id }, facet);
    for (const t of choices(themeRes, true)) {
      const moodRes = wizardOptions(p.eligible, 'mood', { genre: g.id, theme: t.id }, facet);
      for (const md of choices(moodRes, true)) {
        const timeRes = wizardOptions(p.eligible, 'time', { genre: g.id, theme: t.id, mood: md.id }, facet);
        for (const ti of choices(timeRes, false)) {
          const skipped = [themeRes.skip && 'theme', moodRes.skip && 'mood', timeRes.skip && 'time'].filter(
            (s): s is string => Boolean(s),
          );
          out.push({
            c: { genre: g.id, theme: t.id, mood: md.id, time: ti.id },
            weight: (1 / (genres.length + 1)) * t.w * md.w * ti.w,
            skipped,
          });
        }
      }
    }
  }
  return out;
}

/** A pick's score with its parts weighed as `--weights` says, and `without` left out, rounded as `rankMovies` does. */
function weighed(parts: ScoreParts, without?: ScorePart) {
  const score = SCORE_PARTS.reduce((sum, part) => (part === without ? sum : sum + parts[part] * (weights.get(part) ?? 1)), 0);
  return Math.round(score * 10) / 10;
}

/** The picks in the order the pick screen shows them: "Surprise me" deals the best ones in a drawn order. */
const rank = (p: Picking, c: Criteria, limit?: number) => {
  // Weighed differently, the order changes, so every match is ranked before the list is cut.
  const upTo = weights.size ? Infinity : limit;
  let ranked = rankMovies(p.eligible, c, p.ctx.feedback, upTo ? { ...p.opts, limit: upTo } : p.opts);
  if (weights.size) ranked = topRanked(ranked.map((r) => ({ ...r, score: weighed(r.parts!) })), limit);
  return isSurprise(c) ? surpriseOrder(ranked, p.opts) : ranked;
};

/** The answers of a question, as the wizard words them. */
const answers = (c: Criteria) =>
  [
    c.shelf && (c.shelf === JUST_ARRIVED.id ? JUST_ARRIVED.label : (seasonById.get(c.shelf)?.label ?? c.shelf)),
    c.genre && (genreById.get(c.genre)?.label ?? c.genre),
    c.theme && (themeById.get(c.theme)?.label ?? c.theme),
    c.mood && (moodById.get(c.mood)?.label ?? c.mood),
  ]
    .filter(Boolean)
    .join(' + ') || 'no answers';

// ---------------------------------------------------------------------------
// Would it have suggested what the profile watched?
// ---------------------------------------------------------------------------

const FAMILIES = ['Surprise me', 'genre', 'genre + theme', 'genre + mood', 'Just arrived', 'Season'] as const;
type Family = (typeof FAMILIES)[number];

interface Watch {
  key: string;
  at: number;
  fresh: boolean;
  offered: boolean;
  results: Partial<Record<Family, Result>>;
  /** With `--parts`: what each part of the score did on each of its questions. */
  parts: PartRecord[];
}

/** What one part of the score did on one question: its spread over the matches, what it alone says of the watched movie. */
interface PartRecord {
  part: ScorePart | 'score';
  sd: number;
  /** The share of the other matches the watched movie beats on this part alone; null when it isn't among them. */
  alone: number | null;
  /** Whether leaving the part out changes the first pick, and the share of the top 12 that stays. */
  decides?: boolean;
  kept?: number;
}

/** What each part of the score did on one question, `exact` being its matches in the order shown. */
function partRecords(p: Picking, c: Criteria, exact: RankedMovie[], pos: number): PartRecord[] {
  const alone = (xs: number[]) => (pos < 0 || xs.length < 2 ? null : beats(xs, pos));
  const top = new Set(exact.slice(0, MAX_RESULTS).map((r) => r.movie.id));
  const scores = exact.map((r) => r.score);
  const out: PartRecord[] = [{ part: 'score', sd: sd(scores), alone: alone(scores) }];
  for (const part of SCORE_PARTS) {
    const sorted = [...exact].sort((a, b) => weighed(b.parts!, part) - weighed(a.parts!, part));
    const without = isSurprise(c) ? surpriseOrder(sorted, p.opts) : sorted;
    const xs = exact.map((r) => r.parts![part]);
    out.push({
      part,
      sd: sd(xs),
      alone: alone(xs),
      decides: without[0]!.movie.id !== exact[0]!.movie.id,
      kept: without.slice(0, MAX_RESULTS).filter((r) => top.has(r.movie.id)).length / Math.min(MAX_RESULTS, exact.length),
    });
  }
  return out;
}

/** The questions the wizard offered that evening that the watched movie answers, and its shortcuts. */
function questions(p: Picking, m: Movie): { family: Family; c: Criteria }[] {
  const facet = { image: noImage, sagaStarters: p.ctx.sagas?.starters };
  const out: { family: Family; c: Criteria }[] = [{ family: 'Surprise me', c: {} }];
  const first = wizardOptions(p.eligible, 'genre', {}, { ...facet, now: p.opts.now, seen: p.opts.seen, again: p.opts.again });
  // Never Watch again's: only the last time each movie was watched is known, so none is replayed as a second time. Nor
  // the Watchlist's: a movie usually leaves the watchlist once it's watched, so it can't be told who had it on theirs.
  for (const shelf of first.shelves ?? []) {
    if (!matchesShelf(m, shelf.id, p.opts.now)) continue;
    out.push({ family: shelf.id === JUST_ARRIVED.id ? 'Just arrived' : 'Season', c: { shelf: shelf.id } });
  }
  const genres = new Set(first.options.map((o) => o.id));
  for (const genre of m.genres.filter((g) => genres.has(g))) {
    out.push({ family: 'genre', c: { genre } });
    const themes = wizardOptions(p.eligible, 'theme', { genre }, facet);
    if (!themes.skip) {
      for (const o of themes.options) if ((m.themes[o.id] ?? 0) > 0) out.push({ family: 'genre + theme', c: { genre, theme: o.id } });
    }
    const moods = wizardOptions(p.eligible, 'mood', { genre }, facet);
    if (!moods.skip) {
      for (const o of moods.options) if ((m.moods[o.id] ?? 0) > 0) out.push({ family: 'genre + mood', c: { genre, mood: o.id } });
    }
  }
  return out;
}

/** The evening of a watch: what picks went by just before it, and the movie watched as it was in the library then. */
function eveningOf(profileId: number, w: (typeof watched)[number]) {
  const at = w.viewed_at! - 60_000;
  const data = dataAt(profileId, at, [], w.movie_id);
  const m = data.movies.find((x) => x.id === w.movie_id)!;
  const arrival = arrivalTime(m);
  return { p: picking(data, at, { taste: true }), m, at, fresh: arrival != null && at - arrival <= FRESH };
}

function replay(profileId: number): Watch[] {
  const echo = seenEchoes(marksOf(profileId));
  const replayable = watched
    .filter(
      (w) =>
        w.profile_id === profileId &&
        w.viewed_at != null &&
        w.viewed_at >= libraryStart + SETTLING &&
        // A movie that left the library since can't be ranked.
        movieById.has(w.movie_id) &&
        !echo({ movieId: w.movie_id, viewedAt: w.viewed_at }),
    )
    .sort((a, b) => a.viewed_at! - b.viewed_at!);
  return replayable.map((w) => {
    const { p, m, at, fresh } = eveningOf(profileId, w);
    const watch: Watch = {
      key: `${m.id}|${w.viewed_at}`,
      at,
      fresh,
      offered: p.eligible.some((x) => x.id === m.id),
      results: {},
      parts: [],
    };
    const byFamily = new Map<Family, Result[]>();
    for (const { family, c } of questions(p, m)) {
      const exact = rank(p, c, Infinity).filter((r) => r.tier === 0);
      const n = exact.length;
      const pos = exact.findIndex((r) => r.movie.id === m.id);
      if (values.parts && n) watch.parts.push(...partRecords(p, c, exact, pos));
      const rated = [...exact].sort((a, b) => qualityScore(b.movie.ratings) - qualityScore(a.movie.ratings));
      const posRated = rated.findIndex((r) => r.movie.id === m.id);
      const result = resultOf(pos, posRated, n, MAX_RESULTS);
      byFamily.set(family, [...(byFamily.get(family) ?? []), result]);
    }
    for (const [family, rs] of byFamily) {
      watch.results[family] = {
        rr: mean(rs.map((r) => r.rr)),
        h1: mean(rs.map((r) => r.h1)),
        h12: mean(rs.map((r) => r.h12)),
        pctl: mean(rs.map((r) => r.pctl)),
        rrRated: mean(rs.map((r) => r.rrRated)),
        rrRandom: mean(rs.map((r) => r.rrRandom)),
        h12Random: mean(rs.map((r) => r.h12Random)),
      };
    }
    return watch;
  });
}

function scoreTable(watches: Watch[]) {
  console.log(
    `  ${'question'.padEnd(30)}${'watches'.padStart(8)}${'MRR'.padStart(8)}${'hit@1'.padStart(8)}${'hit@12'.padStart(8)}` +
      `${'rank pct'.padStart(10)}   ${'rating only'.padStart(11)}${'random'.padStart(8)}`,
  );
  for (const family of FAMILIES) {
    const segments: [string, Watch[]][] = [
      [family, watches],
      ['  arrived in the last 30 days', watches.filter((w) => w.fresh)],
      ['  the backlog', watches.filter((w) => !w.fresh)],
    ];
    for (const [label, ws] of segments) {
      const rs = ws.flatMap((w) => (w.results[family] ? [w.results[family]] : []));
      if (!rs.length) continue;
      console.log(
        `  ${label.padEnd(30)}${String(rs.length).padStart(8)}${num(mean(rs.map((r) => r.rr))).padStart(8)}` +
          `${pct(mean(rs.map((r) => r.h1)), 1).padStart(8)}${pct(mean(rs.map((r) => r.h12)), 1).padStart(8)}` +
          `${pct(quantile(rs.map((r) => r.pctl), 0.5)).padStart(10)}   ${num(mean(rs.map((r) => r.rrRated))).padStart(11)}` +
          `${num(mean(rs.map((r) => r.rrRandom))).padStart(8)}`,
      );
    }
  }
}

/** `--parts`: what each part of the score does over every question replayed, and the watches that ranked lowest. */
function partsTable(watches: Watch[]) {
  heading('What each part of the score does, over every question replayed, among its matches:');
  console.log(
    `  ${'part'.padEnd(10)}${'varies'.padStart(8)}${'spread'.padStart(8)}${'alone, fresh'.padStart(16)}` +
      `${'alone, backlog'.padStart(16)}${'decides first'.padStart(15)}${'top 12 kept'.padStart(13)}`,
  );
  for (const part of ['score', ...SCORE_PARTS] as const) {
    const rows = watches.flatMap((w) => w.parts.filter((r) => r.part === part).map((r) => ({ ...r, fresh: w.fresh })));
    if (!rows.length) continue;
    const varies = rows.filter((r) => r.sd > 1e-9);
    const alone = (fresh: boolean) => {
      const xs = varies.flatMap((r) => (r.fresh === fresh && r.alone != null ? [r.alone] : []));
      return xs.length ? `${num(mean(xs), 2)} ±${num(margin(xs), 2)}` : '–';
    };
    const decided = rows.flatMap((r) => (r.decides == null ? [] : [r]));
    console.log(
      `  ${part.padEnd(10)}${pct(varies.length / rows.length).padStart(8)}${num(mean(varies.map((r) => r.sd)), 1).padStart(8)}` +
        `${alone(true).padStart(16)}${alone(false).padStart(16)}` +
        `${(decided.length ? pct(mean(decided.map((r) => Number(r.decides)))) : '–').padStart(15)}` +
        `${(decided.length ? pct(mean(decided.map((r) => r.kept!))) : '–').padStart(13)}`,
    );
  }
  console.log(
    '  varies: share of questions where it differs between matches; spread: its SD there; alone: the share of the other\n' +
      '  matches the watched movie beats on it alone (0.5 says nothing), with a 95% margin; decides first: questions whose\n' +
      '  first pick changes without it; top 12 kept: the share of the top 12 that stays without it.',
  );
  const lowest = watches
    .filter((w) => w.offered && w.results.genre)
    .sort((a, b) => b.results.genre!.pctl - a.results.genre!.pctl)
    .slice(0, 10);
  console.log('  ranked lowest on their genre questions (explain one with --watch):');
  for (const w of lowest) {
    const m = movieById.get(Number(w.key.split('|')[0]))!;
    console.log(`    ${day(w.at)}  rank pct ${pct(w.results.genre!.pctl).padStart(4)}  ${name(m)}${w.fresh ? ', fresh' : ''}`);
  }
}

// ---------------------------------------------------------------------------
// Does it go stale?
// ---------------------------------------------------------------------------

/** The same answers every evening, the first pick shown (as the pick screen logs it) and not played. */
function staleness(profileId: number) {
  const start = picking(dataAt(profileId, nextEvening), nextEvening, { taste: true });
  const facet = { image: noImage, sagaStarters: start.ctx.sagas?.starters };
  const genres = wizardOptions(start.eligible, 'genre', {}, facet).options.slice(0, 5);
  const answers: [string, Criteria][] = [['Surprise me', {}], ...genres.map((g): [string, Criteria] => [g.label, { genre: g.id }])];
  heading(`Same answers every evening for ${EVENINGS} evenings, the first pick shown and not played:`);
  for (const [label, c] of answers) {
    const shown: FeedbackEvent[] = [];
    const firsts: number[] = [];
    for (let d = 0; d < EVENINGS; d++) {
      const at = nextEvening + d * DAY;
      const p = picking(dataAt(profileId, at, shown), at, { taste: true });
      const top = rank(p, c)[0];
      if (!top) break;
      firsts.push(top.movie.id);
      shown.push({ movieId: top.movie.id, kind: 'shown', createdAt: at });
    }
    const counts = new Map<number, number>();
    for (const id of firsts) counts.set(id, (counts.get(id) ?? 0) + 1);
    const [mostId, most] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
    console.log(
      `  ${label.padEnd(16)} ${String(counts.size).padStart(3)} different first picks; most often ${
        movieById.get(mostId) ? name(movieById.get(mostId)!) : '–'
      }, ${most} times`,
    );
  }
}

// ---------------------------------------------------------------------------
// What decides tonight's pick, and where the wizard leads
// ---------------------------------------------------------------------------

/** Whether a movie is a clear example of the theme and mood asked for. */
const clearlyFits = (m: Movie, c: Criteria) =>
  (!c.theme || tagStrength(m.themes[c.theme]) >= CLEAR) && (!c.mood || tagStrength(m.moods[c.mood]) >= CLEAR);

function tonight(profileId: number) {
  const p = picking(dataAt(profileId, nextEvening), nextEvening, { taste: true });
  const paths = wizardPaths(p);
  let weight = 0;
  let withClear = 0;
  let clearFirst = 0;
  let bestRated = 0;
  let personalChip = 0;
  let padded = 0;
  let poor = 0;
  const skipped = new Map<string, number>();
  const firstWeight = new Map<number, number>();
  const inTop3 = new Set<number>();
  for (const path of paths) {
    const ranked = rank(p, path.c);
    const top = ranked[0];
    if (!top) continue;
    weight += path.weight;
    // A saga's first part brought in for its sequel needn't have the theme or mood itself, so it says nothing here.
    const { c } = path;
    if (
      (c.theme || c.mood) &&
      matchesCriteria(top.movie, c) &&
      p.eligible.some((m) => matchesCriteria(m, c) && clearlyFits(m, c))
    ) {
      withClear += path.weight;
      if (clearlyFits(top.movie, c)) clearFirst += path.weight;
    }
    const sameTier = ranked.filter((r) => r.tier === top.tier);
    const best = Math.max(...sameTier.map((r) => qualityScore(r.movie.ratings)));
    if (qualityScore(top.movie.ratings) >= best) bestRated += path.weight;
    if (top.reasons.some((r: RankedMovie['reasons'][number]) => !['genre', 'theme', 'mood', 'time', 'rating'].includes(r.kind))) {
      personalChip += path.weight;
    }
    if (ranked.filter((r) => r.tier === 0).length < MIN_RESULTS) padded += path.weight;
    if (qualityScore(top.movie.ratings) < 60) poor += path.weight;
    for (const s of path.skipped) skipped.set(s, (skipped.get(s) ?? 0) + path.weight);
    firstWeight.set(top.movie.id, (firstWeight.get(top.movie.id) ?? 0) + path.weight);
    ranked.slice(0, 3).forEach((r) => inTop3.add(r.movie.id));
  }
  const share = (x: number) => pct(x / weight);
  const top10 = [...firstWeight.values()].sort((a, b) => b - a).slice(0, 10).reduce((a, b) => a + b, 0);
  heading(`Tonight (${day(nextEvening)}), over the ${paths.length} answer paths the wizard offers, each answer equally likely:`);
  const line = (label: string, value: string) => console.log(`  ${label.padEnd(54)}${value}`);
  line('first pick clearly fits the theme and mood asked for', `${pct(clearFirst / withClear)}, where a movie does`);
  line('first pick is the best-rated movie of its tier', share(bestRated));
  line('first pick has a chip beyond the answers and rating', share(personalChip));
  line('first pick rated under 60', share(poor));
  line('fewer than 6 exact matches (padded with close ones)', share(padded));
  line('questions skipped as pointless', ['theme', 'mood', 'time'].map((s) => `${s} ${share(skipped.get(s) ?? 0)}`).join(', '));
  console.log(
    `  eligible movies in some top 3: ${pct(inTop3.size / p.eligible.length)} of ${p.eligible.length}; ` +
      `the 10 most frequent first picks take ${share(top10)} of the paths`,
  );
}

// ---------------------------------------------------------------------------
// "Something like…": what its lists hold, and why
// ---------------------------------------------------------------------------

/**
 * The movies a profile starts "Something like…" from, as the app lists them: watched, marked "Seen it" or said how it
 * was, except "Not for me".
 */
function likeSeeds(profileId: number, at: number): Movie[] {
  const marks = feedback.filter((f) => f.profile_id === profileId && f.created_at < at);
  const ids = new Set([
    ...watched.filter((w) => w.profile_id === profileId && (w.viewed_at ?? 0) < at).map((w) => w.movie_id),
    ...marks.filter((f) => f.kind === 'seen' || isVerdict(f.kind)).map((f) => f.movie_id),
  ]);
  for (const f of marks) if (f.kind === 'disliked') ids.delete(f.movie_id);
  return [...ids].flatMap((id) => movieById.get(id) ?? []);
}

/**
 * From every movie the profile watched: do the picks share a genre or a theme with it, and do a few movies
 * crowd every list?
 */
function likeSummary(profileId: number) {
  const p = picking(dataAt(profileId, nextEvening), nextEvening);
  const seeds = likeSeeds(profileId, nextEvening).filter((m) => allowedFor(m, p.ctx));
  let picks = 0;
  let sameGenre = 0;
  let sameTheme = 0;
  let firstOffGenre = 0;
  const inTop3 = new Map<number, number>();
  for (const seed of seeds) {
    rankSimilar(p.eligible, seed, movies, p.ctx.feedback, p.opts).forEach((r, i) => {
      picks++;
      if (r.movie.genres.some((g) => seed.genres.includes(g))) sameGenre++;
      else if (i === 0) firstOffGenre++;
      if (Object.keys(r.movie.themes).some((t) => (seed.themes[t] ?? 0) > 0)) sameTheme++;
      if (i < 3) inTop3.set(r.movie.id, (inTop3.get(r.movie.id) ?? 0) + 1);
    });
  }
  const crowding = [...inTop3].sort((a, b) => b[1] - a[1]).slice(0, 5);
  heading(`Something like…, from each of the ${seeds.length} movies they watched (the picks shown, up to 12):`);
  const line = (label: string, value: string) => console.log(`  ${label.padEnd(54)}${value}`);
  line('picks sharing a genre with the movie', pct(sameGenre / picks, 1));
  line('picks sharing a theme with it', pct(sameTheme / picks, 1));
  line('first picks with no genre in common', `${firstOffGenre} of ${seeds.length}`);
  line('different movies in some top 3', String(inTop3.size));
  console.log(`  most often in the top 3: ${crowding.map(([id, n]) => `${name(movieById.get(id)!)} ${n}`).join(', ')}`);
}

const featureLabel = (feature: string) => {
  const id = feature.slice(2);
  if (feature.startsWith('t:')) return themeById.get(id)?.label ?? id;
  if (feature.startsWith('m:')) return moodById.get(id)?.label ?? id;
  return id;
};

/** What a pick shares with the liked movie, as shares of their likeness, biggest first. */
function sharedParts(liked: Signature, pick: Signature): string {
  const parts = [...liked].flatMap(([feature, w]) =>
    pick.has(feature) ? [{ feature, part: w * pick.get(feature)! }] : [],
  );
  const total = parts.reduce((sum, p) => sum + p.part, 0);
  return parts
    .sort((a, b) => b.part - a.part)
    .map((p) => `${featureLabel(p.feature)} ${pct(p.part / total)}`)
    .join(' · ');
}

/** `--like`: one movie's "Something like…" list on the evening after the copy, and what each pick shares with it. */
function explainLike(profileId: number, query: string) {
  const q = fold(query);
  const found = movies.filter((m) => fold(m.title).includes(q));
  const liked = found.find((m) => fold(m.title) === q) ?? found[0];
  if (!liked) {
    console.log(`No movie title contains "${query}".`);
    return;
  }
  const p = picking(dataAt(profileId, nextEvening), nextEvening);
  const { entries } = libraryIndex(movies);
  const likedSig = entries.get(liked.id)!.sig;
  const ranked = rankSimilar(p.eligible, liked, movies, p.ctx.feedback, p.opts);

  const profile = profiles.find((x) => x.id === profileId)!;
  heading(`Something like ${name(liked)} for ${profile.name}, on ${day(nextEvening)}:`);
  console.log(
    `  ${'#'.padStart(3)}  ${'match'.padEnd(6)}${'score'.padStart(7)}${'likeness'.padStart(15)}` +
      `${'rating'.padStart(8)}${'personal'.padStart(10)}`,
  );
  ranked.forEach((r, i) => {
    const { sim, share, personal } = r.likeness!;
    const chips = r.reasons
      .filter((x) => ['requested', 'watchlist', 'added', 'saga'].includes(x.kind))
      .map((x) => x.label);
    console.log(
      `  ${String(i + 1).padStart(3)}  ${(r.tier ? 'loose' : 'strong').padEnd(6)}${r.score.toFixed(1).padStart(7)}` +
        `${`${sim.toFixed(3)} ${pct(share)}`.padStart(15)}${Math.round(r.quality).toString().padStart(8)}` +
        `${signed(personal, 1).padStart(10)}  ${[name(r.movie), ...chips].join(' · ')}`,
    );
    console.log(`  ${''.padStart(23)}shares ${sharedParts(likedSig, entries.get(r.movie.id)!.sig)}`);
  });
  if (!ranked.length) console.log('  nothing in common with any movie they may watch');
}

// ---------------------------------------------------------------------------
// One watch, explained
// ---------------------------------------------------------------------------

/** A question's top 12 with each part of their score, and the watched movie (▸) wherever it ranked. */
function printParts(exact: RankedMovie[], pos: number) {
  const cell = (x: number) => (Math.abs(x) < 0.05 ? '·' : x.toFixed(1)).padStart(8);
  console.log(`  ${'#'.padStart(5)}${'score'.padStart(8)}${SCORE_PARTS.map((part) => part.padStart(8)).join('')}`);
  const row = (r: RankedMovie, i: number) =>
    console.log(
      `  ${i === pos ? '▸' : ' '}${String(i + 1).padStart(4)}${r.score.toFixed(1).padStart(8)}` +
        `${SCORE_PARTS.map((part) => cell(r.parts![part])).join('')}  ${name(r.movie)}`,
    );
  exact.slice(0, MAX_RESULTS).forEach(row);
  if (pos >= MAX_RESULTS) row(exact[pos]!, pos);
}

/** `--watch`: each evening the profile watched a movie, replayed: its questions, where it ranked, and what ranked above it. */
function explainWatch(profileId: number, query: string) {
  const q = fold(query);
  const found = movies.filter((m) => fold(m.title).includes(q));
  const movie = found.find((x) => fold(x.title) === q) ?? found[0];
  if (!movie) {
    console.log(`No movie title contains "${query}".`);
    return;
  }
  const profile = profiles.find((x) => x.id === profileId)!;
  const evenings = watched.filter((w) => w.profile_id === profileId && w.movie_id === movie.id && w.viewed_at != null);
  if (!evenings.length) console.log(`\n${profile.name} has no dated watch of ${name(movie)}.`);
  for (const w of evenings) {
    const { p, m, fresh } = eveningOf(profileId, w);
    heading(`${profile.name} watched ${name(m)} on ${day(w.viewed_at!)}${fresh ? ', a fresh arrival' : ''}:`);
    if (!p.eligible.some((x) => x.id === m.id)) console.log('  not offerable that evening (saga order, not on the media server)');
    for (const { family, c } of questions(p, m)) {
      const exact = rank(p, c, Infinity).filter((r) => r.tier === 0);
      const pos = exact.findIndex((r) => r.movie.id === m.id);
      console.log(`\n  ${answers(c)}: ${pos < 0 ? 'not ranked' : `ranked ${pos + 1}`} of ${exact.length}`);
      // The questions that narrow least are the ones whose lists are worth reading.
      if (['genre', 'Just arrived', 'Season'].includes(family)) printParts(exact, pos);
    }
  }
}

// ---------------------------------------------------------------------------
// Saving and comparing runs
// ---------------------------------------------------------------------------

type Saved = Record<string, Record<Family, Record<string, { rr: number; h12: number }>>>;

function toSaved(runs: Map<number, Watch[]>): Saved {
  const out: Saved = {};
  for (const [profileId, ws] of runs) {
    const byFamily = {} as Saved[string];
    for (const family of FAMILIES) {
      byFamily[family] = {};
      for (const w of ws) {
        const r = w.results[family];
        if (r) byFamily[family][w.key] = { rr: r.rr, h12: r.h12 };
      }
    }
    out[profileId] = byFamily;
  }
  return out;
}

function compare(runs: Map<number, Watch[]>, savedFile: string) {
  const before = JSON.parse(readFileSync(savedFile, 'utf8')) as Saved;
  const now = toSaved(runs);
  heading(`Compared with ${savedFile}, watch by watch (mean change, 95% interval):`);
  for (const [profileId, families] of Object.entries(now)) {
    const old = before[profileId];
    if (!old) continue;
    console.log(`  ${profiles.find((p) => String(p.id) === profileId)?.name ?? profileId}`);
    for (const family of FAMILIES) {
      const keys = Object.keys(families[family]).filter((k) => old[family]?.[k]);
      if (keys.length < 5) continue;
      const diff = (k: string, f: 'rr' | 'h12') => families[family][k]![f] - old[family]![k]![f];
      // The same draws for both, so each redrawn sample pairs a watch's two changes.
      const boot = {
        rr: bootstrapMeans(keys.map((k) => diff(k, 'rr'))),
        h12: bootstrapMeans(keys.map((k) => diff(k, 'h12'))),
      };
      const was = mean(keys.map((k) => old[family]![k]!.rr));
      const is = mean(keys.map((k) => families[family][k]!.rr));
      const h12Change = mean(keys.map((k) => diff(k, 'h12')));
      console.log(
        `    ${family.padEnd(14)} MRR ${num(was)} → ${num(is)} (${signed(is - was)}, ${signed(quantile(boot.rr, 0.025))} … ${signed(quantile(boot.rr, 0.975))})` +
          `   hit@12 ${signed(h12Change * 100, 1)} pts (${signed(quantile(boot.h12, 0.025) * 100, 1)} … ${signed(quantile(boot.h12, 0.975) * 100, 1)})`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

console.log(`${movies.length} movies in ${file}`);
console.log(`Library started ${day(libraryStart)}; latest activity ${day(copiedAt)}.`);
const gone = watched.filter((w) => !movieById.has(w.movie_id)).length;
if (gone) console.log(`${gone} watches are of movies that left the library, so they aren't replayed.`);

const chosen = values.profile ? profiles.filter((p) => String(p.id) === values.profile) : profiles;
if (values.weights) console.log(`Parts of the score weighed: ${[...weights].map(([part, w]) => `${part} × ${w}`).join(', ')}.`);
if (values.like || values.watch) {
  if (!chosen[0]) console.log(`\nNo profile ${values.profile}.`);
  else if (values.like) explainLike(chosen[0].id, values.like);
  else explainWatch(chosen[0].id, values.watch!);
} else {
  const runs = new Map<number, Watch[]>();
  const tooFew: string[] = [];
  for (const profile of chosen) {
    const ws = replay(profile.id);
    if (ws.length < MIN_WATCHES) {
      tooFew.push(`${profile.name} (${ws.length})`);
      continue;
    }
    runs.set(profile.id, ws);
    const offered = ws.filter((w) => w.offered).length;
    heading(
      `${profile.name}: would the pick have been what they watched? ${ws.length} watches since ${day(libraryStart + SETTLING)}, ` +
        `${ws.length - offered} of them not offerable that evening (saga order, not on the media server)`,
    );
    if (values.split) {
      const split = Date.parse(values.split);
      console.log(`  before ${values.split}`);
      scoreTable(ws.filter((w) => w.at < split));
      console.log(`  from ${values.split}`);
      scoreTable(ws.filter((w) => w.at >= split));
    } else {
      scoreTable(ws);
    }
    if (values.parts) partsTable(ws);
    staleness(profile.id);
    tonight(profile.id);
    likeSummary(profile.id);
  }
  if (tooFew.length) console.log(`\nToo few watches to judge (${MIN_WATCHES} needed): ${tooFew.join(', ')}.`);

  if (values.compare) compare(runs, path.resolve(cwd, values.compare));
  if (values.save) {
    writeFileSync(path.resolve(cwd, values.save), JSON.stringify(toSaved(runs)));
    console.log(`\nSaved each watch's result to ${path.resolve(cwd, values.save)}.`);
  }
}
