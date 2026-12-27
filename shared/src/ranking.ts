// Ranking the wizard's picks: quality, the answers, the season, sagas, taste and what the profile did and wants.
import type { ComingBack } from './again.ts';
import { pickingDay } from './clock.ts';
import { fitsLimits, matchesCriteria, matchesGenre, matchesMood, matchesTheme, matchesTime } from './criteria.ts';
import {
  WATCHLIST_BONUS,
  addedReasons,
  personalAdjustment,
  profileSignals,
  seededUnit,
  seenReasons,
  wantedReasons,
  type WantedBy,
} from './personal.ts';
import { qualityScore } from './quality.ts';
import { emptySagaState, type SagaState } from './sagas.ts';
import { SEASON_BONUS, arrivedDaysAgo, arrivedLately, inSeason, matchesShelf, onHoliday, shelfMovies } from './shelves.ts';
import { TASTE_CHIP, blendTaste, type TasteProfile } from './tastePoints.ts';
import {
  JUST_ARRIVED,
  SAGA_TIME,
  WATCHLIST,
  WATCH_AGAIN,
  genreById,
  moodById,
  seasonById,
  themeById,
  timeById,
  type SeasonDef,
} from './taxonomy.ts';
import type { Criteria, FeedbackEvent, Movie, Reason } from './types.ts';

/**
 * How much the answers count, for a movie that clearly fits them; a borderline one gets about a third. So a clear
 * example comes before one rated up to 10 points better for a theme, or 6 for a mood (decided with the maintainer).
 */
const MAX_THEME_BONUS = 15;
const MAX_MOOD_BONUS = 9;
const TAG_SATURATION = 6;
/** The next part of a saga the profile has started. */
export const NEXT_PART_BONUS = 4;
/**
 * In the wizard's picks, what the profile wants counts this many times its bonus: a request or the watchlist, a new
 * arrival, the next part of a saga. In replayed watches these said more about what a household picked than the same
 * points of rating. "Something like…" ranks by likeness, and keeps the bonuses as they are.
 */
const WANTED_WEIGHT = 1.5;
/**
 * On Watch again, a movie everyone picking said they loved gets this much, and one only some of them loved their share
 * of it. That's enough to put it before nearly any other, until it was passed over several evenings.
 */
const LOVED_BONUS = 40;
/** Close matches pad a list with fewer exact ones than this. */
export const MIN_RESULTS = 6;
/** One list of picks: the most a ranking returns, and the wizard asks nothing more once this few movies are left. */
export const MAX_RESULTS = 12;

/**
 * The parts of a pick's score: its rating (a saga's average, to start one), how strongly it matches the theme and
 * mood answers, the season's holiday, the next part of a saga, taste, a request or the watchlist, a new arrival,
 * skips, earlier evenings it was shown, having been seen before, and the daily shuffle.
 */
export const SCORE_PARTS = [
  'quality',
  'answers',
  'season',
  'saga',
  'taste',
  'wanted',
  'arrival',
  'skip',
  'shown',
  'seen',
  'jitter',
] as const;
export type ScorePart = (typeof SCORE_PARTS)[number];
/** What each part adds to a pick's score; before rounding, they add up to it. */
export type ScoreParts = Record<ScorePart, number>;

export interface RankedMovie {
  movie: Movie;
  score: number;
  quality: number;
  /** 0 = matches everything, 1 = matches theme or mood, 2 = genre/time only. */
  tier: number;
  /** "Not tonight", this evening: last among the picks of its tier. */
  passed: boolean;
  reasons: Reason[];
  /** Where the score came from, so `npm run eval` can weigh each part. Set by `rankMovies`. */
  parts?: ScoreParts;
  /**
   * Set by `rankSimilar` instead: the likeness to the liked movie (`sim`), as a share of the closest match's
   * (`share`), and what the profile's skips, wishes and sagas add (`personal`).
   */
  likeness?: { sim: number; share: number; personal: number };
}

/** `seen` is every movie someone picking has seen before, and `again` the ones a season's shortcut and Watch again add. */
export interface RankOptions extends ComingBack {
  now: number;
  seed: string;
  limit?: number;
  /** The profile's media server watchlist; its own Watchlist marks count too (see wantedIds). */
  watchlist?: Set<number>;
  /** Unwatched movies the profile requested in Seerr. */
  requested?: Set<number>;
  sagas?: SagaState;
  /** What the profile tends to watch (see taste.ts), or each person's, when several watch together. */
  taste?: TasteProfile | TasteProfile[];
  /** When several watch together: whose request and whose watchlist each wanted movie is, for its chips. */
  wantedBy?: Map<number, WantedBy>;
  /** Movies watched long enough ago may come up like any other, so having been seen before costs nothing. */
  includeWatched?: boolean;
}

/** A tag score as 0..1; anything at or above the saturation point counts fully. */
export function tagStrength(score: number | undefined) {
  return Math.min(score ?? 0, TAG_SATURATION) / TAG_SATURATION;
}

/** How strongly a movie has a mood that goes against this one. */
function againstMood(m: Movie, mood: string) {
  return Math.max(0, ...(moodById.get(mood)?.opposites ?? []).map((id) => tagStrength(m.moods[id])));
}

/**
 * The points for how strongly a movie fits the theme and mood asked for. A close match without the mood loses as many
 * for an opposite one: asked for Light & Fun, a Dark & Heavy movie comes after the others.
 */
export function answerPoints(m: Movie, c: Pick<Criteria, 'theme' | 'mood'>) {
  const theme = c.theme ? tagStrength(m.themes[c.theme]) : 0;
  const mood = c.mood ? tagStrength(m.moods[c.mood]) || -againstMood(m, c.mood) : 0;
  return MAX_THEME_BONUS * theme + MAX_MOOD_BONUS * mood;
}

/** "45m", "1h 05m", "2h": the pick's header and its chips write a length the same way. */
export function formatRuntime(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${String(m).padStart(2, '0')}m` : ''}` : `${m}m`;
}

/** The chips for what the movie matches: the season's holiday, the answers, a short runtime, a high rating. */
function reasonsFor(m: Movie, c: Criteria): Reason[] {
  const reasons: Reason[] = [];
  const season = c.shelf ? seasonById.get(c.shelf) : undefined;
  if (season?.chip && onHoliday(m, season)) reasons.push({ kind: 'season', label: season.chip });
  if (c.genre && m.genres.includes(c.genre)) {
    reasons.push({ kind: 'genre', label: genreById.get(c.genre)?.label ?? c.genre });
  }
  if (c.theme && matchesTheme(m, c.theme)) {
    reasons.push({ kind: 'theme', label: themeById.get(c.theme)?.label ?? c.theme });
  }
  if (c.mood && matchesMood(m, c.mood)) {
    reasons.push({ kind: 'mood', label: moodById.get(c.mood)?.label ?? c.mood });
  }
  const time = timeById.get(c.under ?? c.time ?? '');
  if (time?.maxRuntime && m.runtime && m.runtime <= time.maxRuntime) {
    reasons.push({ kind: 'time', label: `Only ${formatRuntime(m.runtime)}` });
  }
  const { rt, imdb } = m.ratings;
  if (rt != null && rt >= 75) {
    reasons.push({ kind: 'rating', label: `${Math.round(rt)}% on Rotten Tomatoes` });
  } else if (imdb != null && imdb >= 7.5) {
    reasons.push({ kind: 'rating', label: `${imdb.toFixed(1)} on IMDb` });
  }
  return reasons;
}

function sagaTotals(parts: Movie[]) {
  const quality = parts.reduce((sum, m) => sum + qualityScore(m.ratings), 0) / parts.length;
  const runtime = parts.reduce((sum, m) => sum + (m.runtime ?? 0), 0);
  return { quality, runtime };
}

/**
 * Best first. Exact matches always lead, those passed on this evening last; close ones only pad a short list. Leaves
 * `ranked` as it was.
 */
export function topRanked(ranked: RankedMovie[], limit = MAX_RESULTS): RankedMovie[] {
  const sorted = [...ranked].sort((a, b) => a.tier - b.tier || Number(a.passed) - Number(b.passed) || b.score - a.score);
  const exact = sorted.filter((r) => r.tier === 0);
  if (exact.length >= MIN_RESULTS) return exact.slice(0, limit);
  return sorted.slice(0, Math.max(limit, exact.length));
}

/** "Surprise me" deals this many of the best picks in a drawn order. */
const SURPRISE_POOL = 10;

/** "Surprise me" answers none of the questions, and isn't a shortcut. */
export function isSurprise(c: Criteria) {
  return !c.genre && !c.theme && !c.mood && !c.time && !c.shelf;
}

/**
 * "Surprise me": the best picks in an order drawn for the profile and the evening, each as likely as
 * the others to come first, so it isn't always the top-ranked movie. Each movie draws its own place,
 * so the order holds all evening, and the others keep theirs when one drops out of the best. The ones passed on this
 * evening stay last.
 */
export function surpriseOrder(ranked: RankedMovie[], opts: RankOptions): RankedMovie[] {
  const day = pickingDay(opts.now);
  const draw = (r: RankedMovie) => seededUnit(`${opts.seed}|${day}|surprise|${r.movie.id}`);
  const open = ranked.filter((r) => !r.passed);
  const pool = open.slice(0, SURPRISE_POOL).sort((a, b) => draw(b) - draw(a));
  return [...pool, ...open.slice(SURPRISE_POOL), ...ranked.filter((r) => r.passed)];
}

/**
 * A matching sequel whose earlier part is unwatched brings in that part instead, as long as it fits the genre and time
 * answers, what was wrong with the picks before, and a season's shortcut. On "Just arrived" it needn't be new, nor on
 * the watchlist on "Watchlist". Adds those first parts to `base`, and answers them with their sequel's `answerPoints`
 * (the best, of several): they rank as exact matches, as clearly as the sequel fits.
 */
function pullInFirstParts(
  base: Movie[],
  eligible: Movie[],
  c: Criteria,
  sagas: SagaState,
  season: SeasonDef | undefined,
  now: number,
  wanted: Set<number>,
): Map<number, number> {
  const startsFor = new Map<number, number>();
  const eligibleById = new Map(eligible.map((m) => [m.id, m]));
  const inBase = new Set(base.map((m) => m.id));
  for (const parts of sagas.owned.values()) {
    for (const sequel of parts) {
      const first = eligibleById.get(sagas.blockedBy.get(sequel.id)?.id ?? -1);
      if (!first || !matchesCriteria(sequel, c) || !matchesShelf(sequel, c.shelf, now, wanted)) continue;
      if (!matchesGenre(first, c.genre) || !matchesTime(first, c.time) || !fitsLimits(first, c)) continue;
      if (season && !inSeason(first, season)) continue;
      startsFor.set(first.id, Math.max(startsFor.get(first.id) ?? 0, answerPoints(sequel, c)));
      if (!inBase.has(first.id)) {
        base.push(first);
        inBase.add(first.id);
      }
    }
  }
  return startsFor;
}

/**
 * What a saga means for a pick: to start one ("Start a saga"), a saga is judged by all its parts, and says how many it
 * has; the next part of a started one gets NEXT_PART_BONUS; a first part brought in for its sequel says it starts one.
 */
function sagaPart(m: Movie, sagas: SagaState, startingSaga: boolean, startsFor: Map<number, number>) {
  const reasons: Reason[] = [];
  const owned = m.saga ? sagas.owned.get(m.saga.id) : undefined;
  if (startingSaga && owned && m.saga) {
    const totals = sagaTotals(owned);
    reasons.push({ kind: 'saga', label: `Start of ${m.saga.title}` });
    reasons.push({
      kind: 'saga',
      label:
        owned.length === m.saga.parts
          ? `${owned.length} parts, ${formatRuntime(totals.runtime)} in all`
          : `${owned.length} of ${m.saga.parts} parts in your library`,
    });
    return { rating: totals.quality, bonus: 0, reasons };
  }
  if (sagas.next.has(m.id) && m.saga) {
    // Also covers a later part pulled in for a sequel: it continues a saga already started.
    reasons.push({ kind: 'saga', label: `Next in ${m.saga.title}` });
    return { rating: null, bonus: NEXT_PART_BONUS, reasons };
  }
  if (startsFor.has(m.id) && m.saga) reasons.push({ kind: 'saga', label: `Start of ${m.saga.title}` });
  return { rating: null, bonus: 0, reasons };
}

/**
 * Ranks eligible movies for the given criteria.
 * Exact matches always come first; if there are too few, close matches
 * (dropping theme and/or mood) pad the list so there is always something to offer.
 * What was wrong with the picks before (`fitsLimits`) stays out of those too.
 */
export function rankMovies(
  eligible: Movie[],
  c: Criteria,
  feedback: FeedbackEvent[],
  opts: RankOptions,
): RankedMovie[] {
  const signals = profileSignals(feedback, opts);
  const sagas = opts.sagas ?? emptySagaState();
  const startingSaga = c.time === SAGA_TIME;
  const season = c.shelf ? seasonById.get(c.shelf) : undefined;

  // "Start a saga" only offers first parts of sagas the profile hasn't started.
  const base = shelfMovies(eligible, c.shelf, opts.now, { ...opts, wanted: signals.wanted }).filter(
    (m) =>
      matchesGenre(m, c.genre) &&
      matchesTime(m, c.time) &&
      fitsLimits(m, c) &&
      (!startingSaga || sagas.starters.has(m.id)),
  );
  const startsFor = startingSaga
    ? new Map<number, number>()
    : pullInFirstParts(base, eligible, c, sagas, season, opts.now, signals.wanted);

  const watchingAgain = c.shelf === WATCH_AGAIN.id;
  const onWatchlist = c.shelf === WATCHLIST.id;
  const { points: taste, leader } = blendTaste(base, opts.taste);
  /** Where each pick's taste chip goes: after the personal chips, before the ones for the answers. */
  const tasteChipAt = new Map<number, number>();

  const tierOf = (m: Movie): number => {
    if (startsFor.has(m.id)) return 0;
    const theme = matchesTheme(m, c.theme);
    const mood = matchesMood(m, c.mood);
    if (theme && mood) return 0;
    if (c.theme && c.mood && (theme || mood)) return 1;
    return 2;
  };

  const ranked = base.map((m): RankedMovie => {
    const quality = qualityScore(m.ratings);
    const saga = sagaPart(m, sagas, startingSaga, startsFor);
    const adj = personalAdjustment(m, signals, opts);
    const before = opts.seen?.get(m.id);
    const wantedBy = opts.wantedBy?.get(m.id);
    // Watching together, the Watchlist shortcut leads with what several of them saved: it counts for each.
    const others = onWatchlist ? Math.max(0, (wantedBy?.watchlist.length ?? 0) - 1) : 0;
    const parts: ScoreParts = {
      quality: saga.rating ?? quality,
      answers: Math.max(answerPoints(m, c), startsFor.get(m.id) ?? -Infinity),
      season: season && onHoliday(m, season) ? SEASON_BONUS : 0,
      saga: saga.bonus * WANTED_WEIGHT,
      taste: taste.get(m.id) ?? 0,
      ...adj.parts,
      wanted: (adj.parts.wanted + WATCHLIST_BONUS * others) * WANTED_WEIGHT,
      arrival: adj.parts.arrival * WANTED_WEIGHT,
      seen: watchingAgain && before ? (LOVED_BONUS * before.lovedBy.length) / before.people : adj.parts.seen,
    };
    const score = SCORE_PARTS.reduce((sum, part) => sum + parts[part], 0);

    // On "Just arrived" every new arrival says when it came, also once its bonus no longer would.
    const listedNew = c.shelf === JUST_ARRIVED.id && arrivedLately(m, opts.now);
    const arrived = { addedDaysAgo: adj.addedDaysAgo ?? (listedNew ? arrivedDaysAgo(m, opts.now) : null) };
    const personal = [
      ...wantedReasons(adj, wantedBy, onWatchlist),
      ...saga.reasons,
      ...addedReasons(arrived),
      ...seenReasons(before, opts.now, watchingAgain),
    ];
    tasteChipAt.set(m.id, personal.length);
    return {
      movie: m,
      score: Math.round(score * 10) / 10,
      quality,
      tier: tierOf(m),
      passed: signals.passed.has(m.id),
      reasons: [...personal, ...reasonsFor(m, c)],
      parts,
    };
  });

  const top = topRanked(ranked, opts.limit);
  // Explaining taste compares a pick with every watched movie, so only the picks that are shown get it.
  for (const r of top.slice(0, MAX_RESULTS)) {
    if ((taste.get(r.movie.id) ?? 0) < TASTE_CHIP) continue;
    // Watching together, the chip names the person whose taste the pick follows most.
    const who = leader.get(r.movie.id);
    const like = who?.because(r.movie);
    if (!like) continue;
    const label = `Because ${who!.name ?? 'you'} ${like.loved ? 'loved' : 'watched'} ${like.movie.title}`;
    r.reasons.splice(tasteChipAt.get(r.movie.id)!, 0, { kind: 'taste', label });
  }
  return top;
}
