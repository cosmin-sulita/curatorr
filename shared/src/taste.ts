import { DAY, dayStart } from './clock.ts';
import type { TasteProfile } from './tastePoints.ts';
import { cosine, libraryIndex, norm, type IndexEntry, type Signature } from './similar.ts';
import { isVerdict, type FeedbackEvent, type Movie, type VerdictKind } from './types.ts';

/**
 * A profile's taste: what the movies it watched have in common, compared the way "Something like…"
 * compares two movies (TMDB keywords weighted by rarity, themes, moods and genres). Recent watches
 * count most, and what they said of a movie ("How was it?") decides how much it counts.
 * `npm run eval` measures how well it predicts what a profile goes on to watch.
 */

/** A watch counts half as much after this many days. */
const HALF_LIFE_DAYS = 60;
/** Watches with no date count as this old. */
const UNDATED_DAYS = 365;
/** Taste counts for half once a profile has this many watches, and for nothing without any. */
const HALF_CONFIDENCE_WATCHES = 10;
/** "Seen it" says a movie was watched somewhere, not that it was liked. */
const SEEN_WEIGHT = 0.3;
/**
 * What a movie counts for once they've said how it was, next to 1 for a watch they said nothing about. "Not for me"
 * counts against movies like it, half as much as a watch speaks for them, so one bad horror movie doesn't rule out
 * horror (decided with the maintainer).
 */
const VERDICT_WEIGHTS: Record<VerdictKind, number> = { loved: 2, fine: 0.5, disliked: -0.5 };
/**
 * "Seen it" also marks the movie watched on the media server, which dates the watch that moment, and the
 * next sync reads it back. A watch this close to such a mark is the mark (allowing for the server's clock).
 */
const ECHO_MS = 10 * 60 * 1000;

export interface TasteEvent {
  movieId: number;
  /** When, or null if unknown. */
  at: number | null;
  /** Below 0 for a movie that wasn't for them. */
  weight: number;
  /** They said they loved it. */
  loved?: boolean;
}

/** Tells the media server's watches that are only its copy of a "Seen it" mark Curatorr made there. */
export function seenEchoes(feedback: FeedbackEvent[]) {
  const marked = new Map<number, number[]>();
  for (const e of feedback) {
    if (e.kind === 'seen' && e.serverSynced) marked.set(e.movieId, [...(marked.get(e.movieId) ?? []), e.createdAt]);
  }
  return (w: { movieId: number; viewedAt: number | null }) =>
    w.viewedAt != null && (marked.get(w.movieId) ?? []).some((at) => Math.abs(at - w.viewedAt!) <= ECHO_MS);
}

/**
 * Media server watches, plays started from Curatorr and "Seen it" marks: one event per movie, the strongest, weighed by
 * what they said of the movie if they did.
 */
export function tasteEvents(
  watched: { movieId: number; viewedAt: number | null }[],
  feedback: FeedbackEvent[],
): TasteEvent[] {
  const best = new Map<number, TasteEvent>();
  const add = (e: TasteEvent) => {
    const current = best.get(e.movieId);
    if (!current || e.weight > current.weight || (e.weight === current.weight && (e.at ?? 0) > (current.at ?? 0))) {
      best.set(e.movieId, e);
    }
  };
  const echo = seenEchoes(feedback);
  for (const w of watched) if (!echo(w)) add({ movieId: w.movieId, at: w.viewedAt, weight: 1 });
  for (const e of feedback) {
    if (e.kind === 'accepted') add({ movieId: e.movieId, at: e.createdAt, weight: 1 });
    else if (e.kind === 'seen') add({ movieId: e.movieId, at: e.createdAt, weight: SEEN_WEIGHT });
  }
  for (const { movieId, kind, createdAt } of feedback) {
    if (!isVerdict(kind)) continue;
    // Dated by the watch, so what they say of last night's movie counts at once.
    const at = best.get(movieId)?.at ?? createdAt;
    best.set(movieId, { movieId, at, weight: VERDICT_WEIGHTS[kind], ...(kind === 'loved' && { loved: true }) });
  }
  return [...best.values()];
}

/**
 * The profile's taste at `now`, from `events` over `library` (every movie, for keyword rarity).
 * Tonight's watches only count from tomorrow, so the picks stay put all evening. `because` only names
 * watched movies `explainable` allows, such as the ones everyone picking may see.
 */
export function tasteProfile(
  library: Movie[],
  events: TasteEvent[],
  now: number,
  explainable: (m: Movie) => boolean = () => true,
): TasteProfile {
  const index = libraryIndex(library).entries;
  const since = dayStart(now);
  const vector: Signature = new Map();
  const watched: { entry: IndexEntry; weight: number; loved: boolean }[] = [];
  /** Each movie's own part of the vector. One started but not finished can still be picked, and so be compared. */
  const own = new Map<number, number>();
  for (const e of events) {
    if (e.at != null && e.at >= since) continue;
    const entry = index.get(e.movieId);
    if (!entry?.norm) continue;
    const ageDays = e.at == null ? UNDATED_DAYS : (since - e.at) / DAY;
    const weight = e.weight * 0.5 ** (ageDays / HALF_LIFE_DAYS);
    for (const [feature, w] of entry.sig) vector.set(feature, (vector.get(feature) ?? 0) + (weight * w) / entry.norm);
    watched.push({ entry, weight, loved: Boolean(e.loved) });
    own.set(e.movieId, (own.get(e.movieId) ?? 0) + weight);
  }
  const size = norm(vector);
  return {
    confidence: size ? watched.length / (watched.length + HALF_CONFIDENCE_WATCHES) : 0,
    affinity(m) {
      // No floor on a short signature here, unlike "Something like…": counting such a movie as typically long
      // (typicalNorm) measured no better in `npm run eval -- --compare` (2026-10-29: within noise for most questions,
      // a little worse for some, e.g. MRR -0.014 on one profile's Surprise me), so taste compares plain cosines.
      const entry = index.get(m.id);
      if (!entry) return 0;
      const like = cosine(entry.sig, entry.norm, vector, size, 0);
      const weight = own.get(m.id);
      if (!weight) return like;
      // A movie is just like itself, so one given up on would climb for having been started. Its own part comes out of
      // the vector, which leaves its likeness to the rest (the vector's parts are unit long, times their weights).
      const rest = size ** 2 - 2 * weight * like * size + weight ** 2;
      return rest > 1e-9 * size ** 2 ? (like * size - weight) / Math.sqrt(rest) : 0;
    },
    because(m) {
      // The taste vector is a sum over watched movies, so the biggest term of the likeness is the
      // watched movie that contributes most to it. Never one that wasn't for them: its term is below 0.
      const entry = index.get(m.id);
      if (!entry) return null;
      let best: { movie: Movie; loved: boolean } | null = null;
      let most = 0;
      for (const w of watched) {
        if (w.entry.movie.id === m.id || !explainable(w.entry.movie)) continue;
        const share = w.weight * cosine(entry.sig, entry.norm, w.entry.sig, w.entry.norm, 0);
        if (share > most) {
          most = share;
          best = { movie: w.entry.movie, loved: w.loved };
        }
      }
      return best;
    },
  };
}
