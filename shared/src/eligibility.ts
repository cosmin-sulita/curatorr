// Eligibility: what a given profile may be offered at all.
import type { SagaState } from './sagas.ts';
import type { FeedbackEvent, MediaServer, Movie } from './types.ts';

export interface ProfileContext {
  watched: Set<number>;
  feedback: FeedbackEvent[];
  /** Allowed certifications, or null for no restriction. */
  allowedCerts: Set<string> | null;
  /** Only offer movies found on this media server (so its Watch button works); null while matching isn't working. */
  requireServer: MediaServer | null;
  /** Movies the profile can open on the media server (Jellyfin: its library access and parental controls). */
  available?: Set<number> | null;
  /**
   * Watched movies that may come up like any other, where the household wants those (`app.includeWatched`): the ones
   * nobody picking has seen lately (see again.ts). Without it, no watched movie does.
   */
  included?: Set<number>;
  /** Genres that are never offered: a movie with any of them is out. */
  ruledOut?: ReadonlySet<string>;
  /** Where the profile stands in each saga; blocked sequels aren't offered. */
  sagas?: SagaState;
  /** Movies seen long enough ago to come back (see again.ts), though they were watched or marked "Seen it". */
  back?: Set<number>;
}

/**
 * Movies the profile isn't offered: marked Never, or "Not for me" after watching, and, unless they may come back
 * (`back`), the ones marked Seen it and what it watched, apart from the watched ones that may come up (`included`).
 */
export function excludedIds(ctx: Pick<ProfileContext, 'watched' | 'feedback' | 'included' | 'back'>): Set<number> {
  const out = new Set<number>();
  for (const e of ctx.feedback) if (e.kind === 'seen') out.add(e.movieId);
  for (const id of ctx.watched) if (!ctx.included?.has(id)) out.add(id);
  for (const id of ctx.back ?? []) out.delete(id);
  for (const e of ctx.feedback) if (e.kind === 'never' || e.kind === 'disliked') out.add(e.movieId);
  return out;
}

/** Whether the profile's parental restrictions allow the movie. */
export function certAllowed(m: Pick<Movie, 'certification'>, allowedCerts: Set<string> | null) {
  return !allowedCerts || (Boolean(m.certification) && allowedCerts.has(m.certification!.toUpperCase()));
}

/** Whether the library sync found the movie on the media server. */
export function onServer(m: Movie, server: MediaServer): boolean {
  return Boolean(server === 'plex' ? m.plexRatingKey : m.jellyfinId);
}

/** Whether the profile's limits allow the movie: its parental restrictions, and what it can open on the media server. */
export function allowedFor(m: Movie, ctx: Pick<ProfileContext, 'allowedCerts' | 'available'>) {
  return (!ctx.available || ctx.available.has(m.id)) && certAllowed(m, ctx.allowedCerts);
}

/** Whether one of the movie's genres is one they never want. */
export function isRuledOut(m: Movie, genres: ReadonlySet<string> | undefined) {
  return Boolean(genres?.size) && m.genres.some((g) => genres!.has(g));
}

export function eligibleMovies(movies: Movie[], ctx: ProfileContext): Movie[] {
  const excluded = excludedIds(ctx);
  return movies.filter((m) => {
    if (excluded.has(m.id) || isRuledOut(m, ctx.ruledOut)) return false;
    if (ctx.sagas?.blockedBy.has(m.id)) return false;
    if (ctx.requireServer && !onServer(m, ctx.requireServer)) return false;
    return allowedFor(m, ctx);
  });
}
