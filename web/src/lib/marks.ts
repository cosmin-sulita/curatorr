// The profile's marks as the app words and lists them: the toasts after a mark, and the lists Settings opens.
import {
  VERDICT_KINDS,
  genreById,
  wantedReasons,
  type GenreChoice,
  type HiddenMovie,
  type MediaServer,
  type Pick,
  type Profile,
  type ReplyKind,
  type VerdictKind,
} from '@curatorr/shared';
import { Ban, Bookmark, BookmarkMinus, Eye, RotateCcw, ThumbsUp, type LucideIcon } from 'lucide-react';
import type { ServerSyncResult } from './api';
import { listNames, serverCopy, serverName } from './format';

/** What a pick's buttons do with it. `later` is the Watchlist button's internal name. */
export type Decline = 'skipped' | 'later' | 'seen' | 'never';

/** The picks with `pick` back at place `at` (Undo, or a mark that failed). A fresh list may have the movie already. */
export function putBackAt(picks: Pick[], pick: Pick, at: number): Pick[] {
  const others = picks.filter((p) => p.movie.id !== pick.movie.id);
  return [...others.slice(0, at), pick, ...others.slice(at)];
}

/** Toast after a mark, depending on what happened on the media server. Watching together, it names `who`. */
export function markMessage(
  kind: Decline,
  title: string,
  result: ServerSyncResult | undefined,
  server: MediaServer | null,
  who?: string[],
) {
  const name = serverName(server);
  if (kind === 'skipped') return `Not tonight: ${title}`;
  if (who) {
    const failed = result === 'failed' ? `, but couldn't update ${name}` : '';
    if (kind === 'never') return `${title} won't be suggested to ${listNames(who)} again`;
    if (kind === 'seen') return `Marked ${title} as seen for ${listNames(who)}${failed}`;
    const lists = listNames(who.map((n) => `${n}'s`));
    return `Added ${title} to ${lists} ${who.length > 1 ? 'watchlists' : 'watchlist'}${failed}`;
  }
  if (kind === 'never') return `${title} won't be suggested again`;
  if (kind === 'later') {
    if (result === 'synced' || result === 'already') return `${title} is ${serverCopy(server).onWatchlist}`;
    if (result === 'failed') return `Added ${title} to your watchlist, but couldn't reach ${name}`;
    return `Added ${title} to your watchlist`;
  }
  if (result === 'synced') return `Marked ${title} as ${serverCopy(server).watched} in ${name}`;
  if (result === 'failed') return `Marked ${title} as seen, but couldn't update ${name}`;
  return `Marked ${title} as seen`;
}

/** Toast the first time a tick in "Which have you seen?" reaches the media server, or doesn't; null when it has no say. */
export function tickedMessage(result: ServerSyncResult | undefined, server: MediaServer | null) {
  if (result === 'synced') return `What you tick is marked ${serverCopy(server).watched} in ${serverName(server)} too`;
  if (result === 'failed') return `Ticked here, but couldn't update ${serverName(server)}`;
  return null;
}

/** Toast after an Undo the media server didn't answer: the mark stays, so it can be undone again. */
export function stillMarkedMessage(kind: Decline, title: string, server: MediaServer | null) {
  const still = kind === 'later' ? 'on your watchlist' : 'marked as seen';
  return `Couldn't reach ${serverName(server)}, so ${title} is still ${still}`;
}

/** The pick once it's on these people's watchlists only: its chip names who's left, or goes. */
export function withWatchlist(pick: Pick, profileIds: number[], people: Profile[]): Pick {
  const names = people.filter((p) => profileIds.includes(p.id)).map((p) => p.name);
  const who = people.length > 1 ? { requested: [], watchlist: names } : undefined;
  const [chip] = profileIds.length ? wantedReasons({ onWatchlist: true, requested: false }, who) : [];
  const reasons = pick.reasons.flatMap((r) => (r.kind !== 'watchlist' ? [r] : chip ? [chip] : []));
  return { ...pick, onWatchlistOf: profileIds, reasons };
}

/**
 * Toast after taking a movie off watchlists: `off` names whose it came off, `kept` whose it's still on (the
 * server couldn't be reached, or the owner keeps Curatorr from changing an entry made there). Settings' watchlist
 * says the same.
 */
export function unwatchlistMessage(
  title: string,
  result: ServerSyncResult,
  server: MediaServer | null,
  { off, kept, together }: { off: string[]; kept: string[]; together: boolean },
) {
  const name = serverName(server);
  const unreachable = result === 'failed' ? `Couldn't reach ${name}, so ` : '';
  if (together) {
    const lists = (names: string[]) =>
      `${listNames(names.map((n) => `${n}'s`))} ${names.length > 1 ? 'watchlists' : 'watchlist'}`;
    if (!off.length) return `${unreachable}${title} is still on ${lists(kept)}`;
    return `Removed ${title} from ${lists(off)}${kept.length ? `, but it's still on ${lists(kept)}` : ''}`;
  }
  const copy = serverCopy(server);
  if (!off.length) {
    if (unreachable) return `${unreachable}${title} is still on your watchlist`;
    return `${title} is still ${copy.onWatchlist}`;
  }
  return `Removed ${title} from your ${result === 'synced' ? copy.watchlist : 'watchlist'}`;
}

/** The answers to "How was it?", in the order of their buttons. */
export const VERDICTS: { kind: VerdictKind; label: string }[] = [
  { kind: 'loved', label: 'Loved it' },
  { kind: 'fine', label: 'Fine' },
  { kind: 'disliked', label: 'Not for me' },
];

/** The question about a movie. Watching together, it names `who` it's for. */
export function howWas(title: string, who?: string) {
  // O Brother, Where Art Thou? asks already.
  return `${who ? `${who}, how` : 'How'} was ${title}${title.endsWith('?') ? '' : '?'}`;
}

/** Toast after an answer to "How was it?", or its ✕. Watching together, it names `who` it came from. */
export function replyMessage(kind: ReplyKind, title: string, who?: string) {
  if (kind === 'dismissed') return `Won't ask ${who ? `${who} ` : ''}about ${title} again`;
  if (kind === 'fine') return `Noted: ${title} was fine${who ? ` for ${who}` : ''}`;
  return `${who ? `${who} will` : "You'll"} get ${kind === 'loved' ? 'more' : 'fewer'} movies like ${title}`;
}

/** Toast after an answer was taken back in Settings. */
export const takenBackMessage = (title: string) => `Took back your answer about ${title}`;

/** One of the profile's lists: a card in Settings, and a page of its own at /settings/<id>. */
export interface ProfileList {
  id: string;
  /** What's on it, by kind. `later` is the Watchlist's internal name. */
  kinds: readonly HiddenMovie['kind'][];
  title: string;
  Icon: LucideIcon;
  /** What the list is, with the media server Curatorr uses. */
  lede: (server: MediaServer | null, watchAgain: boolean) => string;
  /** How a movie gets on the list, for an empty one. */
  hint: (server: MediaServer | null) => string;
  /** Where to add movies to it. */
  addAt?: string;
}

/** "Which have you seen?", which adds to the Seen it list. */
export const WHICH_SEEN = '/settings/seen/add';

export type MarkListId = 'watchlist' | 'seen' | 'never';

/** The movies the profile marked, each with a button that takes it off. */
export interface MarkList extends ProfileList {
  id: MarkListId;
  action: 'Remove' | 'Restore';
  ActionIcon: LucideIcon;
}

/** The marks' lists, named and ordered like the buttons on a pick. */
export const MARK_LISTS: MarkList[] = [
  {
    id: 'watchlist',
    kinds: ['later'],
    title: 'Watchlist',
    Icon: Bookmark,
    // Only movies in the library: the server's watchlist can hold anything.
    // Without a media server there's no watchlist of its own to add.
    lede: (server) =>
      server
        ? `Movies ${serverCopy(server).onWatchlist} that are in your library, and ones you added from a pick. Picks favour them.`
        : 'Movies you added from a pick. Picks favour them.',
    hint: (server) =>
      server
        ? `Tap Watchlist on a pick, or add a movie to your ${serverCopy(server).watchlist}`
        : 'Tap Watchlist on a pick to save it',
    action: 'Remove',
    ActionIcon: BookmarkMinus,
  },
  {
    id: 'seen',
    kinds: ['seen'],
    title: 'Seen it',
    Icon: Eye,
    lede: (_server, watchAgain) =>
      watchAgain
        ? 'Movies you marked as seen. Ones from a pick can come up to watch again after ten months, ones you add here at any time. Restore one to see it in your usual picks.'
        : 'Movies you marked as seen. Restore one to see it in picks again.',
    hint: () => "Tick the movies you've already seen",
    addAt: WHICH_SEEN,
    action: 'Restore',
    ActionIcon: RotateCcw,
  },
  {
    id: 'never',
    kinds: ['never'],
    title: 'Never',
    Icon: Ban,
    lede: () => "Movies that won't be suggested to you. Restore one to see it in picks again.",
    hint: () => "Tap Never on a pick you don't want",
    action: 'Restore',
    ActionIcon: RotateCcw,
  },
];

export const isMarkList = (id: string | undefined): id is MarkListId => MARK_LISTS.some((l) => l.id === id);

/** What the profile said when asked "How was it?". */
export const VERDICT_LIST: ProfileList = {
  id: 'verdicts',
  kinds: VERDICT_KINDS,
  title: 'How was it?',
  Icon: ThumbsUp,
  lede: () => 'What you said of movies you watched. Change an answer or take it back, and picks follow.',
  hint: () => "You're asked after watching a movie",
};

/** What Settings' Genres card says: how to use it, or the genres that are off, the first two by name once there are more. */
export function genresHint(genres: GenreChoice[]) {
  const off = genres.filter((g) => g.ruledOut).map((g) => genreById.get(g.id)?.label ?? g.id);
  if (!off.length) return 'Switch off what you never want to watch';
  return `Without ${listNames(off.length > 3 ? [...off.slice(0, 2), `${off.length - 2} more`] : off)}`;
}

/** All the profile's lists, in the order Settings shows them. */
export const PROFILE_LISTS: ProfileList[] = [...MARK_LISTS, VERDICT_LIST];
