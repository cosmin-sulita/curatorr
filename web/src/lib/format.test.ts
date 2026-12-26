import { afterEach, describe, expect, it, vi } from 'vitest';
import { endsAt, listNames, plural, relativeTime, runtime, serverCopy, serverName, watchLink } from './format';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0';
const onDevice = (userAgent: string) => vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 0 });

afterEach(() => vi.unstubAllGlobals());

describe('watch links', () => {
  const app = 'https://watch.plex.tv/movie/heat';
  const web = 'https://app.plex.tv/desktop/#!/server/m/details?key=1';

  it('sends phones to watch.plex.tv, in the same tab', () => {
    onDevice(IPHONE);
    expect(watchLink(app, web)).toEqual({ href: app, newTab: false, fallback: null });
  });

  it("falls back to Plex Web when a plex:// link opens no app", () => {
    onDevice(IPHONE);
    expect(watchLink('plex://preplay/?metadataKey=1', web)).toEqual({ href: 'plex://preplay/?metadataKey=1', newTab: false, fallback: web });
  });

  it('opens Plex Web (or Jellyfin) in a new tab on a computer, and nothing without an address', () => {
    onDevice(DESKTOP);
    expect(watchLink(app, web)).toEqual({ href: web, newTab: true, fallback: null });
    expect(watchLink(null, null)).toBeNull();
  });
});

describe('words', () => {
  it('lists names as a sentence does', () => {
    expect(listNames([])).toBe('');
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'], ' & ')).toBe('A, B & C');
  });

  it('counts, and writes a length', () => {
    expect(plural(1, 'movie')).toBe('1 movie');
    expect(plural(3, 'movie')).toBe('3 movies');
    expect(runtime(125)).toBe('2h 05m');
    expect(runtime(null)).toBeNull();
  });

  it('says when a movie would be over, on the clock the device uses', () => {
    // No zone, so this is the evening wherever the tests run.
    const start = Date.parse('2026-10-29T21:36:00');
    expect(endsAt(124, start, 'en-GB')).toBe('23:40');
    // Browsers put a narrow space before PM.
    expect(endsAt(124, start, 'en-US')).toMatch(/^11:40\sPM$/);
    expect(endsAt(181, start, 'en-GB')).toBe('00:37');
  });

  it('says how long ago', () => {
    // No zone, so it's the evening, and yesterday is yesterday, wherever the tests run.
    vi.useFakeTimers({ now: Date.parse('2026-10-29T20:00:00') });
    const ago = (when: string) => relativeTime(Date.parse(when), 'en-GB');
    try {
      expect(relativeTime(null)).toBe('never');
      expect(ago('2026-10-29T19:59:50')).toBe('just now');
      expect(ago('2026-10-29T19:55:00')).toBe('5 min ago');
      expect(ago('2026-10-29T18:00:00')).toBe('2 h ago');
      expect(ago('2026-10-28T23:00:00')).toBe('21 h ago');
      expect(ago('2026-10-28T19:00:00')).toBe('yesterday');
      expect(ago('2026-10-27T23:00:00')).toBe('2 days ago');
      expect(ago('2026-10-23T09:00:00')).toBe('6 days ago');
      // It reads on in "Radarr last called …: imported Dune", with the year once it's another one.
      expect(ago('2026-10-22T20:00:00')).toBe('on 22 October');
      expect(ago('2025-12-12T20:00:00')).toBe('on 12 December 2025');
      // Nearly a day ago, and still today.
      vi.setSystemTime(Date.parse('2026-10-29T23:59:00'));
      expect(ago('2026-10-29T00:05:00')).toBe('24 h ago');
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the media server, and Plex's words without one", () => {
    expect(serverName('jellyfin')).toBe('Jellyfin');
    expect(serverName(null)).toBe('Plex');
    expect(serverCopy('jellyfin').watchlist).toBe('Jellyfin favourites');
    expect(serverCopy(undefined).onWatchlist).toBe('on your Plex Watchlist');
  });
});
