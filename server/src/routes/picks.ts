import {
  FEEDBACK_KINDS,
  LENGTH_LIMITS,
  NO_PREFERENCE,
  STEP_ORDER,
  allowedFor,
  dayStart,
  genreById,
  isMark,
  isReply,
  moodById,
  shelfById,
  themeById,
  timeById,
  type Criteria,
  type FeedbackResponse,
  type GenreChoice,
  type HiddenMovie,
  type ListedMovie,
  type UndoResponse,
  type WatchlistRemoval,
  type WhichSeenMovie,
  type WhyResponse,
  type WizardOptionsResponse,
  type WrongReason,
  type YearReviewResponse,
} from '@curatorr/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parse, type RouteModule } from '../context.ts';
import { HttpError } from '../http.ts';
import { overall, saveFeedback, takeOffWatchlist, undoFeedback } from '../services/marks.ts';
import {
  genresFor,
  likeSeeds,
  limitsFor,
  isLimited,
  onWatchlistOf,
  optionsFor,
  recommendFor,
  similarFor,
  toListed,
  wrongFor,
} from '../services/recommend.ts';
import { startedTogether } from '../services/together.ts';
import { offersWhichSeen, whichSeenFor } from '../services/whichSeen.ts';
import { whyFor, whySearch } from '../services/why.ts';
import { offersYearReview, yearReviewFor } from '../services/yearReview.ts';
import { isAdmin, requireGroup, requireProfile } from '../session.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';

/** An answer to one question: one Curatorr offers, or none. "No preference" counts as none. */
const answer = (known: ReadonlyMap<string, unknown>, what: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v && v !== NO_PREFERENCE ? v : null))
    .refine((v) => v === null || known.has(v), `unknown ${what}`);

/** A shortcut from the first question: one Curatorr knows, or none. */
const shelf = z
  .string()
  .optional()
  .refine((v) => !v || shelfById.has(v), 'unknown shortcut')
  .transform((v) => v || null);

const criteriaSchema = z.object({
  genre: answer(genreById, 'genre'),
  theme: answer(themeById, 'theme'),
  mood: answer(moodById, 'mood'),
  time: answer(timeById, 'time'),
  shelf,
});

/** The answers a pick goes by, and what was wrong with the picks before: too long, too heavy or too old. */
const picksSchema = criteriaSchema.extend({
  under: answer(new Map(LENGTH_LIMITS.map((t) => [t.id, t])), 'length'),
  heavy: z.literal('no').optional(),
  from: z.coerce.number().int().min(1900).max(2100).optional(),
});

/**
 * Whom a mark is for, or who said how a movie was: those `profileIds` names among the people watching, or the device's
 * profile.
 */
function markedFor(group: ProfileRow[], profileIds?: number[]): ProfileRow[] {
  const wanted = [...new Set(profileIds ?? [group[0]!.id])];
  const targets = wanted.flatMap((id) => group.find((r) => r.id === id) ?? []);
  if (!targets.length || targets.length < wanted.length) throw new HttpError(400, 'Mark it for someone watching');
  return targets;
}

/**
 * Nobody marks or lists a movie their parental limits keep from them, or that their Jellyfin account can't
 * open: it would show on their lists, and on their media server. Each person is checked alone, so a grown-up
 * watching with a kid still marks for themselves.
 */
function allowedForEach(store: Store, movie: StoredMovie, rows: ProfileRow[]) {
  if (!rows.every((row) => allowedFor(movie, limitsFor(store, [row])))) throw new HttpError(404, 'Movie not found');
}

/** "Something like…": the movie the picks should resemble. */
const likeSchema = z.object({ like: z.coerce.number().int().positive().optional() });

/** The movies passed on, by id: "12,7,31". */
const passedSchema = z.object({
  passed: z
    .string()
    .regex(/^\d{1,9}(,\d{1,9}){0,99}$/)
    .transform((ids) => ids.split(',').map(Number)),
});

const yearSchema = z.coerce.number().int().min(1900).max(2999);

export const pickRoutes: RouteModule = (app, { store }) => {
  const ready = () => {
    if (!store.get('setupComplete')) throw new HttpError(409, 'Setup is not complete', { needSetup: true });
  };

  app.get('/api/wizard/:step', async (req): Promise<WizardOptionsResponse> => {
    ready();
    // Picks are for the device's profile and anyone watching with it.
    const group = requireGroup(req, store);
    const { step } = parse(z.object({ step: z.enum(STEP_ORDER) }), req.params);
    const criteria: Criteria = parse(criteriaSchema, req.query);
    const options = optionsFor(store, group, step, criteria);
    if (step !== 'genre') return options;
    const yearReview = offersYearReview(store, group);
    return { ...options, ...(offersWhichSeen(store, group, options) && { whichSeen: true }), ...(yearReview && { yearReview }) };
  });

  app.get('/api/recommendations', async (req) => {
    ready();
    const group = requireGroup(req, store);
    const { like } = parse(likeSchema, req.query);
    const criteria: Criteria = parse(picksSchema, req.query);
    return like ? similarFor(store, group, like, criteria) : recommendFor(store, group, criteria);
  });

  /** "What's wrong with these?": the reasons to offer for the picks at the same address, after passing on `passed`. */
  app.get('/api/wrong', async (req): Promise<WrongReason[]> => {
    ready();
    const group = requireGroup(req, store);
    const { like: likedId } = parse(likeSchema, req.query);
    const criteria: Criteria = parse(picksSchema, req.query);
    const { passed } = parse(passedSchema, req.query);
    return wrongFor(store, group, criteria, { likedId, passedIds: passed });
  });

  /** Movies to start "Something like…" from: recently watched, or a title search. */
  app.get('/api/like', async (req) => {
    ready();
    const group = requireGroup(req, store);
    const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
    return likeSeeds(store, group, q);
  });

  /**
   * Shown, skipped and played picks count for everyone watching; Seen it, Never and Watchlist, and what "How was it?"
   * gets back, for whoever `profileIds` names among them (the device's profile when it's on its own). Every row is
   * saved at the same moment, so ranking for the group counts a shared one once. `longAgo` is for a Seen it from
   * "Which have you seen?", which doesn't say when.
   */
  app.post('/api/feedback', async (req): Promise<FeedbackResponse> => {
    const group = requireGroup(req, store);
    const body = parse(
      z
        .object({
          movieId: z.number().int(),
          kind: z.enum(FEEDBACK_KINDS),
          profileIds: z.array(z.number().int()).max(20).optional(),
          longAgo: z.boolean().optional(),
        })
        .refine((b) => !b.longAgo || b.kind === 'seen', 'longAgo is for "seen"'),
      req.body,
    );
    const movie = store.movie(body.movieId);
    if (!movie) throw new HttpError(404, 'Movie not found');
    const personal = isMark(body.kind) || isReply(body.kind);
    const targets = personal ? markedFor(group, body.profileIds) : group;
    allowedForEach(store, movie, targets);
    const at = Date.now();
    // Played on one account, so the others get it marked watched once that account shows it (together.ts).
    if (body.kind === 'accepted' && group.length > 1) startedTogether(store, movie.id, targets.map((r) => r.id), at);
    const { ids, server } = await saveFeedback(store, targets, movie, body.kind, req.log, at, { longAgo: body.longAgo });
    return { id: ids[0]!, ids, ...(server && { server }) };
  });

  /**
   * Undo, or with `?all=1` Settings' Restore, which takes every mark of its kind back. The media server is only changed
   * back when Curatorr changed it in the first place.
   */
  app.delete('/api/feedback/:id', async (req): Promise<UndoResponse> => {
    // Undo after a mark made for someone else in the group, too.
    const group = requireGroup(req, store);
    const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
    const { all } = parse(z.object({ all: z.literal('1').optional() }), req.query);
    const entry = store.feedbackEntryOf(group.map((r) => r.id), id);
    // Someone else's marks only from tonight: the ones made while watching together.
    const othersOlder = entry && entry.profileId !== group[0]!.id && entry.createdAt < dayStart(Date.now());
    if (!entry || othersOlder) throw new HttpError(404, 'Not found');
    const profile = group.find((r) => r.id === entry.profileId)!;
    const server = await undoFeedback(store, profile, entry, req.log, { all: Boolean(all) });
    return { ok: true, ...(server && { server }) };
  });

  /**
   * Takes a movie off the watchlist of those `profileIds` names (the device's profile when it's on its own):
   * their "Watchlist" marks, and the media server's watchlist. Curatorr takes back what it put there itself, but
   * an entry made in Plex or Jellyfin only while the owner lets marks update the server. Answers who among those
   * watching still has it there, e.g. when the server couldn't be reached.
   */
  app.delete('/api/watchlist/:movieId', async (req): Promise<WatchlistRemoval> => {
    const group = requireGroup(req, store);
    const { movieId } = parse(z.object({ movieId: z.coerce.number().int() }), req.params);
    const body = parse(z.object({ profileIds: z.array(z.number().int()).max(20).optional() }), req.body ?? {});
    const movie = store.movie(movieId);
    if (!movie) throw new HttpError(404, 'Movie not found');
    const targets = markedFor(group, body.profileIds);
    allowedForEach(store, movie, targets);
    const results = await Promise.all(targets.map((row) => takeOffWatchlist(store, row, movie, req.log)));
    return { server: overall(results), onWatchlistOf: onWatchlistOf(store, group, movie.id) };
  });

  /** The library's genres, and which of them this profile never wants to be offered. */
  app.get('/api/genres', async (req): Promise<GenreChoice[]> => genresFor(store, requireProfile(req, store)));

  /** Rules one genre out for this profile, or lets it back in: one at a time, so quick taps can't undo each other. */
  app.put('/api/genres', async (req): Promise<GenreChoice[]> => {
    const profile = requireProfile(req, store);
    const { genre, ruledOut } = parse(
      z.object({ genre: z.string().refine((v) => genreById.has(v), 'unknown genre'), ruledOut: z.boolean() }),
      req.body,
    );
    store.setRuledOut(profile.id, genre, ruledOut);
    return genresFor(store, profile);
  });

  /** The movies this profile may have seen before Curatorr, the best known first, or a title search of the library. */
  app.get('/api/which-seen', async (req): Promise<WhichSeenMovie[]> => {
    ready();
    const profile = requireProfile(req, store);
    const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
    return whichSeenFor(store, profile, q);
  });

  /** Keeps its card off this profile's first question. */
  app.post('/api/which-seen/close', async (req) => {
    store.closeWhichSeen(requireProfile(req, store).id);
    return { ok: true };
  });

  /** What the device's profile watched in a year, or in the latest one there's enough of. */
  app.get('/api/year-review', async (req): Promise<YearReviewResponse> => {
    ready();
    const profile = requireProfile(req, store);
    const { year } = parse(z.object({ year: yearSchema.optional() }), req.query);
    return yearReviewFor(store, profile, year);
  });

  /** They opened a year's review, or closed its card, which then stays off this profile's first question. */
  app.post('/api/year-review/seen', async (req) => {
    const profile = requireProfile(req, store);
    const { year } = parse(z.object({ year: yearSchema }), req.body);
    store.setYearSeen(profile.id, year);
    return { ok: true };
  });

  /**
   * Whose answers "Why isn't this offered?" gives: those picking on this device, and everyone's to an administrator.
   * Not while a profile with parental limits holds the device, even one still signed in to settings.
   */
  const asking = (req: FastifyRequest) => {
    const group = requireGroup(req, store);
    return { group, admin: isAdmin(req, store) && !isLimited(store, group[0]!) };
  };

  app.get('/api/why', async (req): Promise<ListedMovie[]> => {
    const { group, admin } = asking(req);
    const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
    return whySearch(store, group, q, admin);
  });

  app.get('/api/why/:movieId', async (req): Promise<WhyResponse> => {
    const { group, admin } = asking(req);
    const { movieId } = parse(z.object({ movieId: z.coerce.number().int() }), req.params);
    return whyFor(store, group, movieId, admin);
  });

  /**
   * Settings' lists, newest first: movies this profile marked "seen" or "never", what it said when asked "How was it?",
   * and its watchlist. The watchlist is what it saved with "Watchlist" in Curatorr plus what's on its media server's
   * (the Plex Watchlist, Jellyfin favourites), as for picks. A movie only the server has on it has no mark, so no `id`.
   */
  app.get('/api/hidden', async (req): Promise<HiddenMovie[]> => {
    const profile = requireProfile(req, store);
    const marks = store.markedMovies(profile.id);
    const saved = new Set(marks.flatMap((m) => (m.kind === 'later' ? [m.movieId] : [])));
    const onServer = store
      .watchlistEntries(profile.id)
      .filter((w) => !saved.has(w.movieId))
      .map((w) => ({ id: null, movieId: w.movieId, kind: 'later' as const, createdAt: w.addedAt }));
    // Stable, so the server's order breaks ties. Entries saved before Curatorr dated them go last.
    const newestFirst = [...marks, ...onServer].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    // Not what the profile's limits keep from it, also when it was listed before they applied.
    const limits = limitsFor(store, [profile]);
    return newestFirst.flatMap(({ movieId, ...entry }): HiddenMovie[] => {
      const movie = store.movie(movieId);
      if (!movie || !allowedFor(movie, limits)) return [];
      return [{ ...entry, movie: toListed(movie) }];
    });
  });
};
