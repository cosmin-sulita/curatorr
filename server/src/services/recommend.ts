import {
  GENRES,
  RESTRICTION_CERTS,
  allowedFor,
  dayStart,
  eligibleMovies,
  excludedIds,
  fitsLimits,
  isRuledOut,
  isSurprise,
  isVerdict,
  onServer,
  qualityScore,
  rankMovies,
  rankSimilar,
  sagaState,
  seenBefore,
  seenEchoes,
  surpriseOrder,
  tasteEvents,
  tasteProfile,
  toAsk,
  wantedIds,
  wizardOptions,
  wrongReasons,
  type Criteria,
  type FeedbackEvent,
  type GenreChoice,
  type LikeSeed,
  type ListedMovie,
  type MediaServer,
  type Movie,
  type MovieDTO,
  type Pick as PickedMovie,
  type PickLimits,
  type ProfileContext,
  type RankOptions,
  type RankedMovie,
  type RecommendationsResponse,
  type SeenBefore,
  type WantedBy,
  type WizardOptionsResponse,
  type WizardStep,
  type WrongReason,
  fold,
} from '@curatorr/shared';
import { HttpError } from '../http.ts';
import { jellyfinLink } from '../integrations/jellyfin.ts';
import { plexLinks } from '../integrations/plex.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import { jellyfinCopies } from './jellyfin.ts';
import { ensurePlexIds } from './plexLibrary.ts';

/** "Something like…" lists this many recently watched movies. */
const LIKE_RECENT = 60;
/** A search of the library finds this many. */
const SEARCH_RESULTS = 30;

function allowedCerts(restriction: string | null): Set<string> | null {
  const certs = restriction ? RESTRICTION_CERTS[restriction as keyof typeof RESTRICTION_CERTS] : undefined;
  return certs ? new Set(certs) : null;
}

export type Limits = Pick<ProfileContext, 'allowedCerts' | 'available'>;

/**
 * What some people may all see, for `allowedFor`. The media server knows best what each can open, so its list decides
 * once Curatorr has read it (`available`). Until then a parental limit's ratings stand in: they're only an estimate,
 * and an account Plex merely calls "restricted" gets the strictest.
 */
export function limitsOf(people: { restriction: string | null; available: Set<number> | null }[]): Limits {
  return {
    allowedCerts: intersection(people.map((p) => (p.available ? null : allowedCerts(p.restriction)))),
    available: intersection(people.map((p) => p.available)),
  };
}

/** What these profiles may all see. Picks get the same from `picking`. */
export const limitsFor = (store: Store, rows: ProfileRow[]): Limits =>
  limitsOf(rows.map((r) => ({ restriction: r.restriction_profile, available: store.availableMovies(r) })));

/** Whether a profile has parental limits: not if it can open every movie the media server has after all. */
export function isLimited(store: Store, row: ProfileRow): boolean {
  if (!row.restriction_profile) return false;
  const server = store.mediaServer();
  if (row.available_at == null || !server) return true;
  const available = store.availableMovies(row)!;
  return store.movies().some((m) => onServer(m, server) && !available.has(m.id));
}

/**
 * The library's genres for Settings, in the vocabulary's order, with what the profile ruled out. One it ruled out stays
 * on the list when its last movie goes, or it couldn't be let back in.
 */
export function genresFor(store: Store, row: ProfileRow): GenreChoice[] {
  const limits = limitsFor(store, [row]);
  const ruledOut = store.ruledOut(row.id);
  const counts = new Map<string, number>();
  for (const m of store.movies()) {
    if (allowedFor(m, limits)) for (const g of m.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return GENRES.map(({ id }) => ({ id, movies: counts.get(id) ?? 0, ruledOut: ruledOut.has(id) })).filter(
    (g) => g.movies > 0 || g.ruledOut,
  );
}

/** Everything ranking needs to know about a profile. `npm run eval` builds it for earlier moments too. */
export interface ProfileData {
  profileId: number;
  /** For chips that say whose a pick is, when several watch together. */
  name: string;
  restriction: string | null;
  movies: Movie[];
  /** What the profile watched on the media server, and when. */
  watched: { movieId: number; viewedAt: number | null }[];
  feedback: FeedbackEvent[];
  /** The profile's media server watchlist (the Plex Watchlist or Jellyfin favourites). */
  watchlist: Set<number>;
  /** Library movies this profile requested in Seerr. */
  requested: Set<number>;
  /** The genres this profile never wants to be offered. */
  ruledOut: Set<string>;
  /** The media server Curatorr uses. */
  server: MediaServer | null;
  /** The movies this profile can open there (its library access and parental controls); null when that isn't known. */
  available: Set<number> | null;
  includeWatched: boolean;
  boostRequests: boolean;
  watchAgain: boolean;
}

export function profileData(store: Store, row: ProfileRow): ProfileData {
  const app = store.get('app');
  return {
    profileId: row.id,
    name: row.name,
    restriction: row.restriction_profile,
    movies: store.movies(),
    watched: store.watchHistory(row.id),
    feedback: store.feedback(row.id),
    watchlist: store.watchlistIds(row.id),
    requested: store.requestedIds(row.id),
    ruledOut: store.ruledOut(row.id),
    server: store.mediaServer(),
    available: store.availableMovies(row),
    includeWatched: app.includeWatched,
    boostRequests: app.boostRequests,
    watchAgain: app.watchAgain,
  };
}

/** A profile's context for ranking at `now`: what it may be offered, and the options to rank it with. */
export interface Picking {
  ctx: ProfileContext;
  eligible: Movie[];
  opts: RankOptions;
}

const union = <T>(sets: Iterable<T>[]) => new Set(sets.flatMap((s) => [...s]));

/** The movies a profile wants to watch (see `wantedIds` in shared). */
const wantedOf = (d: { watchlist: Set<number>; feedback: FeedbackEvent[] }) => wantedIds(d.watchlist, d.feedback);

/** The movies someone watched, and all they have seen: for sagas, that also covers "Seen it". */
export function seenBy(d: Pick<ProfileData, 'watched' | 'feedback' | 'server'>) {
  const watched = new Set(d.watched.map((w) => w.movieId));
  // Without a media server, only what they said of a movie ("How was it?") tells that they watched it.
  if (!d.server) for (const e of d.feedback) if (isVerdict(e.kind)) watched.add(e.movieId);
  return { watched, seen: new Set([...watched, ...d.feedback.flatMap((e) => (e.kind === 'seen' ? [e.movieId] : []))]) };
}

/** What every non-null set holds; null when none limits anything. */
function intersection<T>(sets: (Set<T> | null)[]): Set<T> | null {
  const limits = sets.filter((s): s is Set<T> => s != null);
  return limits.length ? limits.reduce((all, s) => all.intersection(s)) : null;
}

/** Members' marks of the same moment (a group's skip is saved for each of them) count once. */
function dedupe(events: FeedbackEvent[]): FeedbackEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    const key = `${e.movieId}|${e.kind}|${e.createdAt}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/**
 * The context and options for ranking at `now`, for one profile or several watching together. Together, a movie is out
 * if anyone marked it Never or said it wasn't for them, if anyone ruled out one of its genres, if everyone has seen it
 * (watched it, or marked it Seen it), or if one of them has seen it lately (see again.ts); everyone's limits apply; a
 * saga goes on from where everyone has got to, past the parts only some have seen; anyone's watchlist and requests
 * count; and tastes blend (see `tastePoints`). One profile is a group of one. The movies everyone has seen that may
 * come back are `opts.again`, for the shortcuts that offer them (with `watchAgain` off there are none, and one of them
 * having seen a movie is enough to leave it out). With `includeWatched` on, what they watched comes up in the usual picks
 * too, once none of them has seen it lately. `taste` also works out tastes, which only ranking the picks needs.
 */
export function picking(group: ProfileData | ProfileData[], now: number, { taste = false } = {}): Picking {
  const members = Array.isArray(group) ? group : [group];
  // The library and the app's settings are the same for every member.
  const d = members[0]!;
  // Only insist on a server match when matching is actually working.
  const server = d.server;
  const requireServer = server && d.movies.some((m) => onServer(m, server)) ? server : null;
  const views = members.map((m) => {
    const { watched, seen } = seenBy(m);
    // Only requests still waiting to be watched get the boost and the label.
    const requested = d.boostRequests ? m.requested.difference(seen) : new Set<number>();
    return { m, watched, seen, requested, wanted: wantedOf(m) };
  });
  const watched = union(views.map((v) => v.watched));
  // What each member can open is known by TMDB and IMDb id, so it holds even while matching isn't working.
  const limits = limitsOf(members);
  const seenByAll = intersection(views.map((v) => v.seen))!;
  const feedback = members.length > 1 ? dedupe(members.flatMap((m) => m.feedback)) : d.feedback;
  const known =
    d.watchAgain || d.includeWatched
      ? seenBefore(views.map((v) => ({ ...v.m, seen: v.seen })), d.movies, { now, server })
      : new Map<number, SeenBefore>();
  const included = d.includeWatched ? new Set([...watched].filter((id) => known.get(id)?.rested)) : undefined;
  // With `app.watchAgain` off, none of them comes back, so nothing below needs to know of them.
  const seen = d.watchAgain ? known : new Map<number, SeenBefore>();
  const exclusions = { watched, feedback, included };
  // Out because some of a group have seen them, but long enough ago to come back for the others.
  const back = new Set([...excludedIds(exclusions)].filter((id) => seen.get(id)?.by && seen.get(id)!.rested));
  // A part that's out for whoever is picking (marked Never, in a genre they ruled out, or watched lately by only some of
  // a group) is never offered, so it mustn't hold back the parts after it either. One everyone has seen counts as watched.
  const out = excludedIds({ ...exclusions, back });
  const ruledOut = union(members.map((m) => m.ruledOut));
  // Only parts everyone can play and may see count: a part held back by limits mustn't hold back the sequels.
  const playable = d.movies.filter(
    (m) =>
      ((!out.has(m.id) && !isRuledOut(m, ruledOut)) || seenByAll.has(m.id)) &&
      (!requireServer || onServer(m, requireServer)) &&
      allowedFor(m, limits),
  );
  const requested = union(views.map((v) => v.requested));
  const watchlist = union(members.map((m) => m.watchlist));
  const disliked = new Set(feedback.flatMap((e) => (e.kind === 'disliked' ? [e.movieId] : [])));
  const ctx: ProfileContext = {
    watched,
    feedback,
    ...limits,
    sagas: sagaState(playable, seenByAll, disliked, back),
    requireServer,
    included,
    ruledOut,
    back,
  };
  const rested = new Set([...seen].flatMap(([id, before]) => (before.rested && !before.by ? [id] : [])));
  return {
    ctx,
    eligible: eligibleMovies(d.movies, ctx),
    opts: {
      now,
      seen,
      again: eligibleMovies(d.movies.filter((m) => rested.has(m.id)), { ...ctx, back: rested }),
      includeWatched: d.includeWatched,
      seed: members
        .map((m) => m.profileId)
        .sort((a, b) => a - b)
        .join('+'),
      watchlist,
      requested,
      sagas: ctx.sagas,
      wantedBy: members.length > 1 ? wantedBy(views) : undefined,
      taste: !taste
        ? undefined
        : members.length > 1
          ? members.map((m) => ({ ...tasteOf(m), name: m.name }))
          : tasteOf(d),
    },
  };

  /** A member's taste. Its "Because … watched" chip only names movies everyone picking may see. */
  function tasteOf(m: ProfileData) {
    return tasteProfile(d.movies, tasteEvents(m.watched, m.feedback), now, (movie) => allowedFor(movie, limits));
  }
}

/** Whose request, and whose watchlist, each movie someone in the group wants is. */
function wantedBy(views: { m: ProfileData; requested: Set<number>; wanted: Set<number> }[]): Map<number, WantedBy> {
  const out = new Map<number, WantedBy>();
  const entry = (id: number) => out.get(id) ?? out.set(id, { requested: [], watchlist: [] }).get(id)!;
  for (const { m, requested, wanted } of views) {
    for (const id of requested) entry(id).requested.push(m.name);
    for (const id of wanted) entry(id).watchlist.push(m.name);
  }
  return out;
}

/** Who among `rows` has the movie on their watchlist, in their order. */
export function onWatchlistOf(store: Store, rows: ProfileRow[], movieId: number): number[] {
  return rows.flatMap((row) =>
    wantedOf({ watchlist: store.watchlistIds(row.id), feedback: store.feedback(row.id) }).has(movieId) ? [row.id] : [],
  );
}

/** Links that open a movie on the media server, for this profile: `web` in a browser, `app` in its phone apps. */
function watchLinks(store: Store, m: StoredMovie, profileId?: number): { web: string; app: string | null } | null {
  const server = store.mediaServer();
  const jellyfin = store.get('jellyfin');
  if (server === 'jellyfin' && jellyfin) {
    // Jellyfin's apps don't open links, so phones get its web app too.
    const copies = jellyfinCopies(store, profileId, m);
    return copies && { web: jellyfinLink(jellyfin.publicUrl ?? jellyfin.url, jellyfin.serverId, copies[0]), app: null };
  }
  const plex = store.get('plex');
  return server === 'plex' && m.plexRatingKey && plex.machineId ? plexLinks(plex.machineId, m.plexRatingKey, m.plexSlug) : null;
}

export function toDTO(store: Store, m: StoredMovie, profileId?: number): MovieDTO {
  const links = watchLinks(store, m, profileId);
  return {
    id: m.id,
    title: m.title,
    year: m.year,
    overview: m.overview,
    runtime: m.runtime,
    certification: m.certification,
    genres: m.genres,
    ratings: m.ratings,
    posterUrl: m.posterUrl,
    fanartUrl: m.fanartUrl,
    trailerId: m.trailerId,
    watchUrl: links?.web ?? null,
    watchAppUrl: links?.app ?? null,
    saga: m.saga ? { title: m.saga.title, part: m.saga.part, parts: m.saga.parts } : null,
    imdbId: m.imdbId,
    tmdbId: m.tmdbId,
  };
}

/** What Settings' lists and "How was it?" show of a movie, and no more: a long watchlist is hundreds of them. */
export const toListed = (m: Movie): ListedMovie => ({ id: m.id, title: m.title, year: m.year, posterUrl: m.posterUrl });

/** The profiles picking: one, or several watching together. */
const groupData = (store: Store, rows: ProfileRow[]) => rows.map((row) => profileData(store, row));

/** A group's data, and what ranking needs from it at a moment (see `pickingFor`). */
export interface Prepared {
  group: ProfileData[];
  picking: Picking;
}

/** `Prepared` worked out from the store, without keeping it as `pickingFor` does. */
export function prepare(store: Store, rows: ProfileRow[], now: number, { taste = false } = {}): Prepared {
  const group = groupData(store, rows);
  return { group, picking: picking(group, now, { taste }) };
}

/** The groups worked out last for each store, and the database version they were read at. */
const prepared = new WeakMap<Store, { version: number; groups: Map<string, Prepared> }>();
/** A profile with and without taste, and a group or two. */
const KEEP_GROUPS = 4;

/**
 * `groupData` and `picking` for these profiles at `now`, worked out once for the dozens of requests a screen's
 * look-ahead makes, each of which would read the profiles' whole history again. All of it is dropped at the next
 * write to the database, so a mark, an Undo, a profile read, a sync or a setting changes the very next answer.
 * Groups are kept apart in their order, which says whose name comes first on a chip, and by evening, which is all that
 * taste and the movies coming back depend on. Only `opts.now` is the request's own. In a library of 3,000 movies, a
 * profile with heavy history holds about 1 MB, three watching together 2.5 MB.
 */
export function pickingFor(store: Store, rows: ProfileRow[], now: number, { taste = false } = {}): Prepared {
  const version = store.version();
  let kept = prepared.get(store);
  if (!kept || kept.version !== version) prepared.set(store, (kept = { version, groups: new Map() }));
  const key = `${rows.map((r) => r.id).join(',')}|${dayStart(now)}|${taste ? 'taste' : ''}`;
  let found = kept.groups.get(key);
  if (found) kept.groups.delete(key);
  else {
    found = prepare(store, rows, now, { taste });
    if (kept.groups.size >= KEEP_GROUPS) kept.groups.delete(kept.groups.keys().next().value!);
  }
  // The most recent last, so the first one is the one asked for longest ago.
  kept.groups.set(key, found);
  return { group: found.group, picking: { ...found.picking, opts: { ...found.picking.opts, now } } };
}

export function optionsFor(store: Store, rows: ProfileRow[], step: WizardStep, criteria: Criteria): WizardOptionsResponse {
  const now = Date.now();
  const { group, picking: { ctx, eligible, opts } } = pickingFor(store, rows, now);
  const options = wizardOptions(eligible, step, criteria, {
    image: (m, kind) => (kind === 'fanart' ? (m.fanartUrl ?? m.posterUrl) : (m.posterUrl ?? m.fanartUrl)),
    sagaStarters: ctx.sagas?.starters,
    now,
    seen: opts.seen,
    again: opts.again,
    wanted: wantedIds(opts.watchlist, ctx.feedback),
  });
  // The first question also asks how the movies they just watched were.
  if (step !== 'genre') return options;
  const allowed = store.movies().filter((m) => allowedFor(m, ctx));
  const asks = toAsk(group, allowed, { now, server: group[0]!.server });
  return { ...options, howWasIt: asks.map((ask) => ({ ...ask, movie: toListed(ask.movie) })) };
}

async function toPicks(store: Store, group: ProfileData[], ranked: RankedMovie[]): Promise<PickedMovie[]> {
  const plexIds = await ensurePlexIds(store, ranked.map((r) => r.movie as StoredMovie));
  const wanted = group.map((d) => ({ profileId: d.profileId, movies: wantedOf(d) }));
  return ranked.map((r) => ({
    // Together, the copy to open is the one of the device's profile, who comes first.
    movie: toDTO(store, { ...(r.movie as StoredMovie), ...plexIds.get(r.movie.id) }, group[0]!.profileId),
    score: r.score,
    closeMatch: r.tier > 0,
    reasons: r.reasons,
    onWatchlistOf: wanted.flatMap((w) => (w.movies.has(r.movie.id) ? [w.profileId] : [])),
  }));
}

async function toResponse(store: Store, group: ProfileData[], ranked: RankedMovie[]): Promise<RecommendationsResponse> {
  return { total: ranked.filter((r) => r.tier === 0).length, picks: await toPicks(store, group, ranked) };
}

function rankAnswers({ ctx, eligible, opts }: Picking, criteria: Criteria): RankedMovie[] {
  const ranked = rankMovies(eligible, criteria, ctx.feedback, opts);
  return isSurprise(criteria) ? surpriseOrder(ranked, opts) : ranked;
}

export async function recommendFor(store: Store, rows: ProfileRow[], criteria: Criteria): Promise<RecommendationsResponse> {
  const { group, picking } = pickingFor(store, rows, Date.now(), { taste: true });
  return toResponse(store, group, rankAnswers(picking, criteria));
}

/** The movie "Something like…" starts from: one everyone picking may see. */
function likedBy({ ctx }: Picking, store: Store, id: number): StoredMovie {
  const liked = store.movie(id);
  if (!liked || !allowedFor(liked, ctx)) throw new HttpError(404, 'Movie not found');
  return liked;
}

const rankLike = (store: Store, { ctx, eligible, opts }: Picking, liked: StoredMovie, limits: PickLimits) =>
  rankSimilar(eligible.filter((m) => fitsLimits(m, limits)), liked, store.movies(), ctx.feedback, opts);

/** "Something like…": the eligible movies that share the most with one the profile loved. */
export async function similarFor(
  store: Store,
  rows: ProfileRow[],
  likedId: number,
  limits: PickLimits = {},
): Promise<RecommendationsResponse> {
  const { group, picking } = pickingFor(store, rows, Date.now());
  const liked = likedBy(picking, store, likedId);
  const ranked = rankLike(store, picking, liked, limits);
  return { ...(await toResponse(store, group, ranked)), like: { id: liked.id, title: liked.title } };
}

/** What a group asked for: movies for their answers, or like the one `likedId` is. */
export interface Asked {
  criteria: Criteria;
  likedId?: number;
}

/**
 * The picks a group gets for what it asked, without the movies in `dealt`, which it had before: "Decide from every
 * phone" deals more of them once none of the first ones matched.
 */
function rankUndealt(store: Store, rows: ProfileRow[], { criteria, likedId }: Asked, dealt: ReadonlySet<number>) {
  const { group, picking: all } = pickingFor(store, rows, Date.now(), { taste: !likedId });
  const undealt = (movies: Movie[]) => movies.filter((m) => !dealt.has(m.id));
  const again = all.opts.again && undealt(all.opts.again);
  const picking = { ...all, eligible: undealt(all.eligible), opts: { ...all.opts, again } };
  const ranked = likedId
    ? rankLike(store, picking, likedBy(all, store, likedId), criteria)
    : rankAnswers(picking, criteria);
  return { group, ranked };
}

/** The movies to decide between (see `rankUndealt`), and how many there would be. */
export async function shortlistFor(store: Store, rows: ProfileRow[], asked: Asked, dealt: ReadonlySet<number>) {
  const { group, ranked } = rankUndealt(store, rows, asked, dealt);
  return toPicks(store, group, ranked);
}
export const countUndealt = (store: Store, rows: ProfileRow[], asked: Asked, dealt: ReadonlySet<number>) =>
  rankUndealt(store, rows, asked, dealt).ranked.length;

/**
 * "What's wrong with these?": what they may say of the picks for these answers, or like that movie, after passing on the
 * ones in `passedIds`. Each reason leaves enough picks they haven't passed on tonight, also counting a pass that is
 * still being saved.
 */
export function wrongFor(
  store: Store,
  rows: ProfileRow[],
  c: Criteria,
  { likedId, passedIds }: { likedId?: number; passedIds: number[] },
): WrongReason[] {
  const { picking } = pickingFor(store, rows, Date.now());
  const { ctx, eligible, opts } = picking;
  const liked = likedId ? likedBy(picking, store, likedId) : null;
  const ids = new Set(passedIds);
  // Only movies they may be offered: Watch again and a season also offer ones they have seen.
  const passed = [...new Set([...eligible, ...(opts.again ?? [])])].filter((m) => ids.has(m.id));
  return wrongReasons(passed, c, (limits) => {
    const next = { ...c, ...limits };
    const ranked = liked ? rankLike(store, picking, liked, next) : rankMovies(eligible, next, ctx.feedback, opts);
    return ranked.filter((r) => !r.passed && !ids.has(r.movie.id)).length;
  });
}

/**
 * Movies to start "Something like…" from: without a query, what the profile (or anyone watching
 * together) watched on the media server, marked "Seen it" or said how it was, most recent first, without those that
 * weren't for one of them, or are of a genre one of them ruled out; with one, matching titles in the library, watched
 * first. What they ticked in "Which have you seen?" has no date, so it comes last. Only movies everyone may see.
 */
export function likeSeeds(store: Store, rows: ProfileRow[], q = ''): LikeSeed[] {
  const { group, picking: { ctx } } = pickingFor(store, rows, Date.now());
  const watchedAt = new Map<number, number>();
  const latest = (id: number, at: number) => watchedAt.set(id, Math.max(watchedAt.get(id) ?? 0, at));
  for (const d of group) {
    const ticked = seenEchoes(d.feedback.filter((e) => e.longAgo));
    for (const w of d.watched) latest(w.movieId, ticked(w) ? 0 : (w.viewedAt ?? 0));
    for (const e of d.feedback) if (e.kind === 'seen') latest(e.movieId, e.longAgo ? 0 : e.createdAt);
  }
  const verdicts = group.flatMap((d) => d.feedback.filter((e) => isVerdict(e.kind)));
  for (const e of verdicts) if (!watchedAt.has(e.movieId)) latest(e.movieId, e.createdAt);
  const disliked = new Set(verdicts.flatMap((e) => (e.kind === 'disliked' ? [e.movieId] : [])));
  const movies = store.movies().filter((m) => allowedFor(m, ctx));
  const toSeed = (m: StoredMovie): LikeSeed => ({
    id: m.id,
    title: m.title,
    year: m.year,
    posterUrl: m.posterUrl,
    watched: watchedAt.has(m.id),
  });

  if (!q.trim()) {
    return movies
      .filter((m) => watchedAt.has(m.id) && !disliked.has(m.id) && !isRuledOut(m, ctx.ruledOut))
      .sort((a, b) => watchedAt.get(b.id)! - watchedAt.get(a.id)! || a.title.localeCompare(b.title))
      .slice(0, LIKE_RECENT)
      .map(toSeed);
  }
  return searchTitles(movies, q, (m) => watchedAt.has(m.id)).map(toSeed);
}

/** The movies whose title has `q` in it: `first` ones first, then titles that start with it, then by rating. */
export function searchTitles<T extends Movie>(movies: T[], q: string, first: (m: T) => boolean = () => false): T[] {
  const query = fold(q.trim());
  return movies
    .flatMap((m) => {
      const title = fold(m.title);
      if (!title.includes(query)) return [];
      return [{ m, first: first(m), prefix: title.startsWith(query), quality: qualityScore(m.ratings) }];
    })
    .sort(
      (a, b) => Number(b.first) - Number(a.first) || Number(b.prefix) - Number(a.prefix) || b.quality - a.quality,
    )
    .slice(0, SEARCH_RESULTS)
    .map(({ m }) => m);
}
