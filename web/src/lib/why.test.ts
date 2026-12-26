import { DAY, type MediaServer, type SeenBy, type WhyAnswer, type WhyLower, type WhyPlace, type WhyReason } from '@curatorr/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinal, whyText } from './why';

beforeEach(() => vi.stubEnv('TZ', 'UTC'));
afterEach(() => vi.unstubAllEnvs());

const NOW = Date.parse('2026-12-18T21:00:00Z');
const [ALEX, SAM, KIDS] = [{ id: 1, name: 'Alex' }, { id: 2, name: 'Sam' }, { id: 3, name: 'Kids' }] as const;
const movie = { id: 9, title: 'Heat', year: 1995, posterUrl: null, certification: 'R' as string | null };

/** The answer for `people` in words, on Alex's phone in Britain. */
const say = (answer: Partial<WhyAnswer>, { server = 'plex' as MediaServer | null, ...over } = {}) =>
  whyText(
    { people: [ALEX], reasons: [], place: null, ...answer },
    { movie, me: ALEX.id, server, now: NOW, locale: 'en-GB', ...over },
  );
const texts = (reason: WhyReason, people: WhyAnswer['people'] = [ALEX], opts = {}) =>
  say({ people, reasons: [reason] }, opts).lines.map((l) => l.text);

describe('what keeps a movie out, in words', () => {
  const at = NOW - 3 * DAY;

  it('says "you" to the profile on this device, and names everyone else', () => {
    const never = (...who: number[]): WhyReason => ({ kind: 'never', who, at });
    expect(say({ reasons: [never(1)] })).toEqual({
      who: 'You',
      offered: false,
      verdict: 'Kept out of the picks',
      lines: [{ text: 'You marked it Never on 15 December.', link: { to: '/settings/never', label: 'Never' } }],
    });
    // Somebody else's marks can't be undone from here.
    expect(say({ people: [SAM], reasons: [never(2)] })).toMatchObject({
      who: 'Sam',
      lines: [{ text: 'Sam marked it Never on 15 December.' }],
    });
    expect(say({ people: [SAM], reasons: [never(2)] }).lines[0]).not.toHaveProperty('link');
    const together = say({ people: [ALEX, SAM], reasons: [never(1, 2), { kind: 'genre', who: [2], genre: 'Science Fiction' }] });
    expect(together.who).toBe('Alex and Sam');
    expect(together.lines).toEqual([
      { text: 'Alex and Sam marked it Never.', link: { to: '/settings/never', label: 'Never' } },
      { text: 'Sam switched off Sci-Fi.' },
    ]);
  });

  it('writes the year of a date in another one', () => {
    expect(texts({ kind: 'disliked', who: [1], at: Date.parse('2025-12-30T20:00:00Z') })).toEqual([
      'You said it was Not for me on 30 December 2025.',
    ]);
  });

  it('tells watching it from marking it, and says when it can come back', () => {
    const seen = (people: SeenBy[], over = {}): WhyReason => ({ kind: 'seen', people, shortcut: true, from: null, on: null, ...over });
    const by = (over: Partial<SeenBy>): SeenBy => ({ id: 1, watched: true, at: null, marked: null, ...over });
    expect(texts(seen([by({ at })]))).toEqual(['You watched it on 15 December.']);
    expect(texts(seen([by({})]))).toEqual(['You have watched it.']);
    expect(texts(seen([by({ watched: false, marked: at })]))).toEqual(['You marked it Seen it on 15 December.']);
    expect(texts(seen([by({ at: at - 9 * DAY, marked: at })]))).toEqual([
      'You watched it on 6 December and marked it Seen it on 15 December.',
    ]);
    const from = Date.parse('2027-10-12T04:00:00Z');
    expect(texts(seen([by({ at })], { from }))[1]).toBe('It can come back on Watch again from 12 October 2027.');
    expect(texts(seen([by({ id: 2 })], { from, shortcut: false }), [ALEX, SAM])).toEqual([
      'Sam has watched it.',
      'It can come back from 12 October 2027.',
    ]);
    expect(say({ reasons: [seen([by({ at })], { on: 'christmas' })] })).toMatchObject({
      verdict: 'Only on Christmas',
      lines: [{}, { text: "It can come up on Christmas, but not in the usual picks." }],
    });
  });

  it('links to where a "Seen it" or an answer is taken back, and nowhere for a watch on the media server', () => {
    const link = (person: Partial<SeenBy>, server: MediaServer | null = 'plex') => {
      const people = [{ id: 1, watched: true, at, marked: null, ...person }];
      return say({ reasons: [{ kind: 'seen', people, shortcut: true, from: null, on: null }] }, { server }).lines[0]!.link?.to;
    };
    expect(link({ marked: at })).toBe('/settings/seen');
    expect(link({ watched: false, marked: at })).toBe('/settings/seen');
    expect([link({}), link({}, null), link({ id: 2 }, null)]).toEqual([undefined, '/settings/verdicts', undefined]);
  });

  it("explains sagas, limits and what the media server doesn't have", () => {
    const first = { id: 1, title: 'Alien', year: 1979, posterUrl: null };
    expect(texts({ kind: 'saga', first })).toEqual(['Alien comes first in its saga.']);
    expect(texts({ kind: 'server' })).toEqual(["Plex didn't have it at the last library sync."]);
    const limits = (limit: 'library' | 'rating' | 'unread', opts = {}) =>
      texts({ kind: 'limits', who: [3], limit }, [ALEX, KIDS], opts)[0];
    expect(limits('library', { server: 'jellyfin' })).toBe("Kids can't open it in Jellyfin.");
    expect(limits('unread', { server: 'jellyfin' })).toBe("Curatorr hasn't read yet what Kids can open in Jellyfin.");
    expect(limits('rating')).toBe("It's rated R, over the limit for Kids.");
    expect(limits('rating', { movie: { ...movie, certification: null } })).toBe("It has no age rating, and there's a limit for Kids.");
  });
});

describe('where it ranks, in words', () => {
  const place = (over: Partial<WhyPlace> = {}): WhyPlace => ({ at: 43, of: 71, best: null, lower: [], ...over });
  const lines = (over: Partial<WhyPlace>, people: WhyAnswer['people'] = [ALEX]) =>
    say({ people, place: place(over) }).lines.map((l) => l.text);

  it('counts places as people do', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 43, 100, 111, 122].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '43rd', '100th', '111th', '122nd',
    ]);
  });

  it('gives its place and the genre to pick, and says so when nothing lowers it', () => {
    expect(say({ place: place({ best: { genre: 'Thriller', at: 6, of: 14 } }) })).toEqual({
      who: 'You',
      offered: true,
      verdict: 'Can come up: 43rd of 71 tonight',
      lines: [
        { text: "Pick Thriller and it's 6th of 14." },
        { text: 'Nothing lowers it. The ones before it rate higher, or suit you better.' },
      ],
    });
    expect(lines({ at: 12 })).toEqual(["That's among the 12 a list of picks shows."]);
  });

  it('says what lowers it, and until when', () => {
    const skipped = (over: Partial<WhyLower & { kind: 'skipped' }> = {}): WhyLower[] => [
      { kind: 'skipped', at: NOW - 5 * DAY, times: 1, until: NOW + 9 * DAY, tonight: false, ...over },
    ];
    expect(lines({ lower: skipped() })).toEqual(['You passed on it on 13 December, so it ranks lower until 27 December.']);
    expect(lines({ lower: skipped({ times: 3 }) }, [SAM])).toEqual([
      'Sam passed on it 3 times, last on 13 December, so it ranks lower until 27 December.',
    ]);
    expect(lines({ lower: skipped({ times: 2 }) })[0]).toMatch(/^You passed on it twice, last on 13 December, /);
    expect(lines({ lower: skipped({ tonight: true }) }, [ALEX, SAM])).toEqual([
      'It was passed on tonight, so it waits behind the others until 4 am, and ranks lower until 27 December.',
    ]);
    expect(lines({ lower: [{ kind: 'shown', evenings: 1 }, { kind: 'taste' }] })).toEqual([
      'It was shown on 1 evening in the last month, and not played.',
      "It's little like what you watch.",
    ]);
    expect(lines({ lower: [{ kind: 'seen', who: [2] }, { kind: 'taste' }] }, [ALEX, SAM])).toEqual([
      'Sam has seen it before.',
      "It's little like what Alex and Sam watch.",
    ]);
    expect(lines({ lower: [{ kind: 'taste' }] }, [SAM])).toEqual(["It's little like what Sam watches."]);
  });

  it('gives the ratings, and says what a missing one counts as', () => {
    const ratings = (critics: number | null, score: number | null) =>
      lines({ lower: [{ kind: 'ratings', critics, audience: score == null ? null : { site: 'IMDb', score } }] })[0];
    expect(ratings(48, 5.9)).toBe('Its ratings are below most others: 48% on Rotten Tomatoes and 5.9 on IMDb.');
    expect(ratings(null, 6)).toBe(
      'Its ratings are below most others: no Rotten Tomatoes score and 6.0 on IMDb. What is missing counts as 50%.',
    );
    expect(ratings(40, null)).toContain('40% on Rotten Tomatoes and no IMDb rating. What is missing');
  });
});
