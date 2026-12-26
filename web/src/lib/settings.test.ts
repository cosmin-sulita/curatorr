import type { AppStatus, SettingsProfile, SettingsResponse } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import { sized } from './pictures';
import { missingMovies, resumeAt, syncOverdue, turnoverElsewhere } from './settings';

const profile = (serverUser: boolean) => ({ serverUser }) as SettingsProfile;
const settings = (over: Partial<SettingsResponse>) =>
  ({ radarr: null, server: null, seerr: null, profiles: [], ...over }) as unknown as SettingsResponse;

describe('where setup carries on after a reload', () => {
  const radarr = { url: 'http://radarr', hasApiKey: true };

  it('starts at Radarr, before anything is saved or while the settings are unknown', () => {
    expect(resumeAt(undefined)).toBe('radarr');
    expect(resumeAt(settings({}))).toBe('radarr');
  });

  it('asks for the media server until its users are profiles', () => {
    expect(resumeAt(settings({ radarr }))).toBe('server');
    expect(resumeAt(settings({ radarr, server: 'plex', profiles: [profile(false)] }))).toBe('server');
  });

  it('offers Seerr after the media server, and finishes once it is connected', () => {
    expect(resumeAt(settings({ radarr, server: 'plex', profiles: [profile(true)] }))).toBe('seerr');
    const seerr = { url: 'http://seerr' } as SettingsResponse['seerr'];
    expect(resumeAt(settings({ radarr, server: 'plex', profiles: [profile(true)], seerr }))).toBe('finish');
  });

  it("finishes after the media server was skipped, which leaves a profile of Curatorr's own", () => {
    expect(resumeAt(settings({ radarr, profiles: [profile(false)] }))).toBe('finish');
  });
});

describe('when Settings points an administrator at a failing sync', () => {
  const HOUR = 3_600_000;
  const now = 100 * HOUR;
  const status = (over: Partial<AppStatus['library']>, isAdmin = true) =>
    ({ isAdmin, setupComplete: true, library: { lastError: 'Radarr: HTTP 502', lastSync: now - 25 * HOUR, ...over } }) as AppStatus;

  it('waits until nothing has synced for a day, since most failures pass by themselves', () => {
    expect(syncOverdue(status({}), now)).toBe(true);
    expect(syncOverdue(status({ lastSync: null }), now)).toBe(true);
    expect(syncOverdue(status({ lastSync: now - 23 * HOUR }), now)).toBe(false);
  });

  it('says nothing without a failure, however long ago the last sync was, nor to anyone else', () => {
    expect(syncOverdue(status({ lastError: null }), now)).toBe(false);
    expect(syncOverdue(status({}, false), now)).toBe(false);
    expect(syncOverdue(undefined, now)).toBe(false);
  });
});

describe("movies the media server doesn't have", () => {
  const missing = (movies: number, matched: number) =>
    missingMovies({ movies, matched, at: 0, error: null, syncing: false }, 'Plex');

  it('says how many are never offered, and what to check', () => {
    expect(missing(120, 117)).toBe(
      "3 movies aren't in Plex, so they're never offered. Check the libraries chosen under Connections.",
    );
    expect(missing(120, 119)).toMatch(/^1 movie isn't in Plex, so it's never offered\./);
  });

  it('says nothing when it has them all, or none, since picks then go without it', () => {
    expect(missing(120, 120)).toBeNull();
    expect(missing(120, 0)).toBeNull();
    expect(missing(0, 0)).toBeNull();
  });
});

describe('when the server keeps another time', () => {
  // 4 am in Greenwich, as with the TZ=Etc/UTC of the sample compose file.
  const turnover = Date.UTC(2026, 0, 15, 4);

  it('says when the evening ends here', () => {
    expect(turnoverElsewhere(turnover, 'Europe/Berlin')).toEqual({ time: '5 am', zone: 'Europe/Berlin' });
    expect(turnoverElsewhere(turnover, 'America/Los_Angeles')?.time).toBe('8 pm');
    expect(turnoverElsewhere(turnover, 'Asia/Kolkata')?.time).toBe('9:30 am');
  });

  it('says nothing where it is 4 am here too, whatever the zone is called', () => {
    expect(turnoverElsewhere(turnover, 'Europe/London')).toBeNull();
    expect(turnoverElsewhere(turnover, 'UTC')).toBeNull();
  });
});

describe('picture sizes', () => {
  it('asks TMDB for another width, and leaves other pictures as they are', () => {
    expect(sized('https://image.tmdb.org/t/p/w500/p.jpg', 'w185')).toBe('https://image.tmdb.org/t/p/w185/p.jpg');
    expect(sized('/api/image/1/poster', 'w185')).toBe('/api/image/1/poster');
    expect(sized(null, 'w185')).toBeNull();
  });
});
