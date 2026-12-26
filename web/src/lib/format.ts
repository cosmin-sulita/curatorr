import { formatRuntime, type MediaServer } from '@curatorr/shared';

/** A movie's length as its chips write it, or null when unknown. */
export function runtime(minutes: number | null) {
  return minutes ? formatRuntime(minutes) : null;
}

/** When a movie started at `from` is over, as this device writes the time: "23:40", or "11:40 PM". */
export function endsAt(minutes: number, from: number, locale?: string) {
  return new Date(from + minutes * 60_000).toLocaleTimeString(locale, { timeStyle: 'short' });
}

/** A date in a sentence, as this device writes it: "12 December", with the year when it's another one. */
export function dayOf(at: number, now = Date.now(), locale?: string) {
  const thisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: thisYear ? undefined : 'numeric' });
}

/** How long ago, to read on in a sentence: "5 min ago", "yesterday", "on 12 December". */
export function relativeTime(epochMs: number | null, locale?: string) {
  if (!epochMs) return 'never';
  const now = Date.now();
  const minutes = Math.round((now - epochMs) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  // By the calendar, so "yesterday" is the day before today. Rounded, since a day the clocks change isn't 24 hours.
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(epochMs).setHours(0, 0, 0, 0)) / 86_400_000);
  if (hours < 24 || days < 1) return `${hours} h ago`;
  if (days === 1) return 'yesterday';
  return days < 7 ? `${days} days ago` : `on ${dayOf(epochMs, now, locale)}`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export { listNames } from '@curatorr/shared';

/** The media server's own words, for copy that names it. */
export interface ServerCopy {
  name: string;
  /** Whose users become profiles. */
  home: string;
  /** Its watchlist, as people know it there. */
  watchlist: string;
  /** "… is on your Plex Watchlist", "… is in your Jellyfin favourites". */
  onWatchlist: string;
  /** What Seen it marks a movie there. */
  watched: string;
  /** Who manages it, mid-sentence: "Only the Plex server owner can…". */
  admins: string;
  /** An administrator's title beside their profile. */
  adminTitle: string;
  /** What the PIN pad asks for: Plex Home's own PIN, or one Curatorr keeps. */
  pin: string;
}

const SERVER_COPY: Record<MediaServer, ServerCopy> = {
  plex: {
    name: 'Plex',
    home: 'Plex Home',
    watchlist: 'Plex Watchlist',
    onWatchlist: 'on your Plex Watchlist',
    watched: 'watched',
    admins: 'the Plex server owner',
    adminTitle: 'Owner',
    pin: 'Plex PIN',
  },
  jellyfin: {
    name: 'Jellyfin',
    home: 'Jellyfin',
    watchlist: 'Jellyfin favourites',
    onWatchlist: 'in your Jellyfin favourites',
    watched: 'played',
    admins: 'a Jellyfin administrator',
    adminTitle: 'Administrator',
    pin: 'PIN',
  },
};

/** The media server's words. Without one they're Plex's, so the demo and the README's screenshots read as before. */
export const serverCopy = (server: MediaServer | null | undefined) => SERVER_COPY[server ?? 'plex'];

/** The media server's name in the UI. Without one (the demo, say), Curatorr talks about Plex, as it always did. */
export const serverName = (server: MediaServer | null | undefined) => serverCopy(server).name;

/** iPhones and iPads. iPadOS reports itself as a Mac, so also look for touch. */
export function isIOS() {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Phones and tablets. */
export const isMobileDevice = () => /android/i.test(navigator.userAgent) || isIOS();

export interface WatchLink {
  href: string;
  newTab: boolean;
  /** For plex:// links: where to go if no app picks the link up. */
  fallback: string | null;
}

/**
 * The Watch button's link for this device. With Plex, phones get a watch.plex.tv link, which the
 * Plex apps claim as a universal/app link, opened in the same window because iOS hands those
 * to the app most reliably on a direct tap. Movies without one use the plex:// scheme. On
 * desktop it's Plex Web. Jellyfin's apps take no links, so every device gets its web app.
 */
export function watchLink(appUrl: string | null, webUrl: string | null): WatchLink | null {
  if (appUrl && isMobileDevice()) {
    return { href: appUrl, newTab: false, fallback: appUrl.startsWith('plex:') ? webUrl : null };
  }
  return webUrl ? { href: webUrl, newTab: true, fallback: null } : null;
}

/** After following a plex:// link: if no app opened within a moment, go to the fallback. */
export function fallBackIfStillHere(url: string) {
  const timer = window.setTimeout(() => {
    if (document.visibilityState === 'visible') window.location.href = url;
  }, 1500);
  document.addEventListener('visibilitychange', () => window.clearTimeout(timer), { once: true });
}

export function vibrate(ms = 12) {
  navigator.vibrate?.(ms);
}
