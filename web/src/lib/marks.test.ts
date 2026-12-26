import { MARK_KINDS, VERDICT_KINDS, type Pick, type Profile } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import {
  genresHint,
  howWas,
  isMarkList,
  markMessage,
  MARK_LISTS,
  PROFILE_LISTS,
  putBackAt,
  replyMessage,
  stillMarkedMessage,
  tickedMessage,
  unwatchlistMessage,
  VERDICT_LIST,
  withWatchlist,
} from './marks';

const person = (id: number, name: string): Profile => ({
  id,
  name,
  avatarUrl: null,
  isAdmin: false,
  restrictionProfile: null,
  pinProtected: false,
  linked: true,
});

describe('putting a pick back', () => {
  const pick = (id: number) => ({ movie: { id } }) as Pick;
  const ids = (picks: Pick[]) => picks.map((p) => p.movie.id);

  it('goes where it was', () => {
    expect(ids(putBackAt([pick(2), pick(3)], pick(1), 0))).toEqual([1, 2, 3]);
    expect(ids(putBackAt([pick(1), pick(3)], pick(2), 1))).toEqual([1, 2, 3]);
    expect(ids(putBackAt([], pick(1), 0))).toEqual([1]);
  });

  it('never shows a movie twice, when a fresh list has it again', () => {
    // Not tonight, then "Look again" (or a refresh) brings the movie back lower down, then Undo.
    expect(ids(putBackAt([pick(2), pick(3), pick(1)], pick(1), 0))).toEqual([1, 2, 3]);
  });
});

describe('what a mark says', () => {
  it('tells what happened on the media server', () => {
    expect(markMessage('later', 'Heat', 'synced', 'plex')).toBe('Heat is on your Plex Watchlist');
    expect(markMessage('later', 'Heat', 'synced', 'jellyfin')).toBe('Heat is in your Jellyfin favourites');
    expect(markMessage('later', 'Heat', 'failed', 'plex')).toBe("Added Heat to your watchlist, but couldn't reach Plex");
    expect(markMessage('seen', 'Heat', 'synced', 'jellyfin')).toBe('Marked Heat as played in Jellyfin');
    expect(markMessage('seen', 'Heat', 'skipped', null)).toBe('Marked Heat as seen');
    expect(markMessage('skipped', 'Heat', undefined, 'plex')).toBe('Not tonight: Heat');
  });

  it('names who, when several watch together', () => {
    expect(markMessage('never', 'Heat', undefined, 'plex', ['A', 'B'])).toBe("Heat won't be suggested to A and B again");
    expect(markMessage('later', 'Heat', 'failed', 'plex', ['A', 'B'])).toBe(
      "Added Heat to A's and B's watchlists, but couldn't update Plex",
    );
  });

  it("says a mark is still there when the media server couldn't take it back", () => {
    expect(stillMarkedMessage('seen', 'Heat', 'plex')).toBe("Couldn't reach Plex, so Heat is still marked as seen");
    expect(stillMarkedMessage('later', 'Heat', 'jellyfin')).toBe(
      "Couldn't reach Jellyfin, so Heat is still on your watchlist",
    );
  });

  it('says whose watchlist a movie came off, and whose it stays on', () => {
    expect(unwatchlistMessage('Heat', 'synced', 'plex', { off: ['A'], kept: [], together: false })).toBe(
      'Removed Heat from your Plex Watchlist',
    );
    expect(unwatchlistMessage('Heat', 'skipped', 'plex', { off: [], kept: ['A'], together: false })).toBe(
      'Heat is still on your Plex Watchlist',
    );
    expect(unwatchlistMessage('Heat', 'failed', 'plex', { off: [], kept: [], together: false })).toBe(
      "Couldn't reach Plex, so Heat is still on your watchlist",
    );
    expect(unwatchlistMessage('Heat', 'synced', 'plex', { off: ['A'], kept: ['B'], together: true })).toBe(
      "Removed Heat from A's watchlist, but it's still on B's watchlist",
    );
  });
});

describe('"How was it?"', () => {
  it('asks about the movie, by name when several watch together', () => {
    expect(howWas('Heat')).toBe('How was Heat?');
    expect(howWas('Heat', 'A')).toBe('A, how was Heat?');
    expect(howWas('O Brother, Where Art Thou?')).toBe('How was O Brother, Where Art Thou?');
  });

  it('says what an answer does', () => {
    expect(replyMessage('loved', 'Heat')).toBe("You'll get more movies like Heat");
    expect(replyMessage('fine', 'Heat')).toBe('Noted: Heat was fine');
    expect(replyMessage('disliked', 'Heat')).toBe("You'll get fewer movies like Heat");
    expect(replyMessage('dismissed', 'Heat')).toBe("Won't ask about Heat again");
  });

  it('names who said it, when several watch together', () => {
    expect(replyMessage('loved', 'Heat', 'A')).toBe('A will get more movies like Heat');
    expect(replyMessage('fine', 'Heat', 'A')).toBe('Noted: Heat was fine for A');
    expect(replyMessage('dismissed', 'Heat', 'A')).toBe("Won't ask A about Heat again");
  });
});

describe('a pick taken off watchlists', () => {
  const pick = {
    movie: { id: 1 },
    reasons: [
      { kind: 'watchlist', label: "On A's and B's watchlists" },
      { kind: 'theme', label: 'Heist' },
    ],
    onWatchlistOf: [1, 2],
  } as unknown as Pick;

  it("names who's left in its chip", () => {
    const left = withWatchlist(pick, [2], [person(1, 'A'), person(2, 'B')]);
    expect(left.onWatchlistOf).toEqual([2]);
    expect(left.reasons).toEqual([
      { kind: 'watchlist', label: "On B's watchlist" },
      { kind: 'theme', label: 'Heist' },
    ]);
  });

  it('drops the chip once nobody has it', () => {
    expect(withWatchlist(pick, [], [person(1, 'A')]).reasons).toEqual([{ kind: 'theme', label: 'Heist' }]);
  });
});

it("knows the profile's lists by their address", () => {
  expect(isMarkList('watchlist')).toBe(true);
  expect(isMarkList('later')).toBe(false);
  // What they said of movies has a page of its own.
  expect(isMarkList(VERDICT_LIST.id)).toBe(false);
});

it('says what the media server does with the ticks of "Which have you seen?"', () => {
  expect(tickedMessage('synced', 'plex')).toBe('What you tick is marked watched in Plex too');
  expect(tickedMessage('synced', 'jellyfin')).toBe('What you tick is marked played in Jellyfin too');
  expect(tickedMessage('failed', 'plex')).toBe("Ticked here, but couldn't update Plex");
  expect([tickedMessage('already', 'plex'), tickedMessage('skipped', null), tickedMessage(undefined, null)]).toEqual([null, null, null]);
});

it('only says that seen movies can come back while they do', () => {
  const seen = MARK_LISTS.find((l) => l.id === 'seen')!;
  expect(seen.lede('plex', true)).toContain('ten months');
  expect(seen.lede('plex', false)).not.toContain('ten months');
});

it('has every mark and answer on one of the lists, and only one', () => {
  const listed = PROFILE_LISTS.flatMap((l) => l.kinds);
  expect([...listed].sort()).toEqual([...MARK_KINDS, ...VERDICT_KINDS].sort());
});

it('names the genres that are off, the first two of a longer list', () => {
  const hint = (...off: string[]) =>
    genresHint(['Comedy', 'Horror', 'Science Fiction', 'War', 'Western'].map((id) => ({ id, movies: 3, ruledOut: off.includes(id) })));
  expect(hint()).toBe('Switch off what you never want to watch');
  expect(hint('Science Fiction')).toBe('Without Sci-Fi');
  expect(hint('Horror', 'War', 'Western')).toBe('Without Horror, War and Western');
  expect(hint('Comedy', 'Horror', 'War', 'Western')).toBe('Without Comedy, Horror and 2 more');
});
