import { XMLParser } from 'fast-xml-parser';
import type { RestrictionProfile } from '@curatorr/shared';
import { config } from '../config.ts';
import { normalizeBaseUrl, notTheApp, request, requestJson, requestOk, TIMEOUT, UpstreamError } from '../http.ts';

/** Plex's cloud hosts. Exported so tests can point them at a fake server. */
export const PLEX_HOSTS = {
  tv: 'https://plex.tv',
  /** Plex Discover: the Watchlist lives here. */
  discover: 'https://discover.provider.plex.tv',
};
const SERVICE = 'Plex';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: false });

export function plexHeaders(clientId: string, token?: string | null): Record<string, string> {
  return {
    Accept: 'application/json',
    'X-Plex-Product': 'Curatorr',
    'X-Plex-Version': config.version,
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Platform': 'Web',
    'X-Plex-Device': 'Curatorr',
    'X-Plex-Device-Name': 'Curatorr',
    ...(token ? { 'X-Plex-Token': token } : {}),
  };
}

/** Some plex.tv v1 endpoints ignore Accept and answer in XML. */
async function jsonOrXml(res: Response): Promise<any> {
  const text = await res.text();
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(text);
  return xml.parse(text);
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const bool = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true';

// ---------------------------------------------------------------------------
// plex.tv: sign in, account, servers, Plex Home
// ---------------------------------------------------------------------------

export interface PlexPin {
  id: number;
  code: string;
}

export async function createPin(clientId: string): Promise<PlexPin> {
  const pin = await requestJson<{ id: number; code: string }>(SERVICE, `${PLEX_HOSTS.tv}/api/v2/pins?strong=true`, {
    method: 'POST',
    headers: plexHeaders(clientId),
  });
  return { id: pin.id, code: pin.code };
}

export function authUrl(clientId: string, code: string): string {
  const params = new URLSearchParams({
    clientID: clientId,
    code,
    'context[device][product]': 'Curatorr',
  });
  return `https://app.plex.tv/auth#?${params.toString()}`;
}

export async function checkPin(clientId: string, id: number): Promise<string | null> {
  const pin = await requestJson<{ authToken: string | null }>(SERVICE, `${PLEX_HOSTS.tv}/api/v2/pins/${id}`, {
    headers: plexHeaders(clientId),
  });
  return pin.authToken || null;
}

export interface PlexAccount {
  id: number;
  uuid: string;
  username: string;
  title: string;
  thumb: string | null;
}

export async function getAccount(clientId: string, token: string): Promise<PlexAccount> {
  const a = await requestJson<any>(SERVICE, `${PLEX_HOSTS.tv}/api/v2/user`, { headers: plexHeaders(clientId, token) });
  return { id: Number(a.id), uuid: a.uuid, username: a.username, title: a.title || a.username, thumb: a.thumb ?? null };
}

export interface PlexConnection {
  uri: string;
  address: string;
  port: number;
  protocol: string;
  local: boolean;
  relay: boolean;
}

export interface PlexServer {
  name: string;
  machineId: string;
  accessToken: string | null;
  owned: boolean;
  connections: PlexConnection[];
}

export async function getServers(clientId: string, token: string): Promise<PlexServer[]> {
  const resources = await requestJson<any[]>(
    SERVICE,
    `${PLEX_HOSTS.tv}/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=0`,
    { headers: plexHeaders(clientId, token) },
  );
  return resources
    .filter((r) => String(r.provides ?? '').split(',').includes('server'))
    .map((r) => ({
      name: r.name,
      machineId: r.clientIdentifier,
      accessToken: r.accessToken ?? null,
      owned: bool(r.owned),
      connections: asArray<any>(r.connections).map((c) => ({
        uri: c.uri,
        address: c.address,
        port: Number(c.port),
        protocol: c.protocol,
        local: bool(c.local),
        relay: bool(c.relay),
      })),
    }));
}

export interface PlexHomeUser {
  id: number;
  title: string;
  thumb: string | null;
  admin: boolean;
  guest: boolean;
  protected: boolean;
  restrictionProfile: RestrictionProfile;
}

const RESTRICTIONS = new Set(['little_kid', 'older_kid', 'teen']);

function toRestriction(user: any): RestrictionProfile {
  const value = user.restrictionProfile ?? user.restriction_profile;
  if (RESTRICTIONS.has(value)) return value;
  // Custom restrictions (a rating limit or labels set by hand) aren't readable here: assume the strictest.
  return bool(user.restricted) ? 'little_kid' : null;
}

export async function getHomeUsers(clientId: string, token: string): Promise<PlexHomeUser[]> {
  const res = await request(SERVICE, `${PLEX_HOSTS.tv}/api/home/users`, { headers: plexHeaders(clientId, token) });
  const body = await jsonOrXml(res);
  // Anything but a list, even an empty one, would pass for everyone having left.
  if (!Array.isArray(body?.users) && body?.MediaContainer == null) {
    throw new UpstreamError(SERVICE, "couldn't read the Plex Home users");
  }
  const users = asArray<any>(body.users ?? body.MediaContainer.User);
  return users.map((u) => ({
    id: Number(u.id),
    title: u.title || u.username || 'Plex user',
    thumb: u.thumb ?? null,
    admin: bool(u.admin),
    guest: bool(u.guest),
    protected: bool(u.protected),
    restrictionProfile: toRestriction(u),
  }));
}

const PLEX_LETTER_AVATAR = 'https://plex.tv/avatars/';

/**
 * Reads where a plex.tv avatar URL redirects to. Uploaded photos go to assets.plex.tv; users without one
 * go to Gravatar with Plex's letter avatar as the fallback, so the answer is a `d=404` probe that tells
 * whether they have a real Gravatar.
 */
export function plexDefaultAvatar(location: string): 'own' | 'default' | string {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return 'own';
  }
  if (url.href.startsWith(PLEX_LETTER_AVATAR)) return 'default';
  if (!/(^|\.)gravatar\.com$/.test(url.hostname)) return 'own';
  if (!url.searchParams.get('d')?.startsWith(PLEX_LETTER_AVATAR)) return 'own';
  url.searchParams.set('d', '404');
  return url.href;
}

/** The user's own avatar, or null when Plex would only draw its letter avatar. Keeps the thumb on any error. */
export async function ownAvatar(thumb: string | null): Promise<string | null> {
  if (!thumb) return null;
  try {
    const res = await fetch(thumb, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT.quick) });
    const verdict = plexDefaultAvatar(res.headers.get('location') ?? '');
    if (verdict === 'default') return null;
    if (verdict === 'own') return thumb;
    const gravatar = await fetch(verdict, { method: 'HEAD', signal: AbortSignal.timeout(TIMEOUT.quick) });
    return gravatar.status === 404 ? null : thumb;
  } catch {
    return thumb;
  }
}

/** Switches to a Plex Home user and returns that user's plex.tv token. */
export async function switchHomeUser(clientId: string, adminToken: string, userId: number, pin?: string) {
  const qs = pin ? `?pin=${encodeURIComponent(pin)}` : '';
  try {
    const res = await request(SERVICE, `${PLEX_HOSTS.tv}/api/home/users/${userId}/switch${qs}`, {
      method: 'POST',
      headers: plexHeaders(clientId, adminToken),
    });
    const body = await jsonOrXml(res);
    const user = body.user ?? body;
    const token = user.authToken ?? user.authenticationToken;
    if (!token) throw new UpstreamError(SERVICE, 'switching user returned no token');
    return token as string;
  } catch (err) {
    if (err instanceof UpstreamError && (err.status === 401 || err.status === 403)) {
      throw new UpstreamError(SERVICE, pin ? 'wrong PIN' : 'this profile needs its PIN', err.status);
    }
    throw err;
  }
}

/** The token a given plex.tv user must use against a specific server. */
export async function serverTokenFor(clientId: string, userToken: string, machineId: string): Promise<string | null> {
  const servers = await getServers(clientId, userToken);
  return servers.find((s) => s.machineId === machineId)?.accessToken ?? null;
}

// ---------------------------------------------------------------------------
// Plex Media Server
// ---------------------------------------------------------------------------

export interface PlexLibrary {
  key: string;
  title: string;
  count?: number;
}

export interface PlexItem {
  ratingKey: string;
  title: string;
  year: number | null;
  viewCount: number;
  lastViewedAt: number | null;
  /** watch.plex.tv identifier, e.g. "godzilla-2014". */
  slug: string | null;
  /** Plex metadata id from the `plex://movie/<id>` guid; the Watchlist is keyed by it. */
  plexGuid: string | null;
  tmdbId: number | null;
  imdbId: string | null;
}

/** One time someone played something to the end, from the server's own history. */
export interface PlexPlay {
  id: string;
  /** What was played: movie, episode, track… */
  type: string;
  /** The item played; null once it has left Plex, which then only knows its title and release date. */
  ratingKey: string | null;
  sectionKey: string | null;
  title: string;
  releaseYear: number | null;
  /** The server's own id for whoever played it: `OWNER_ACCOUNT` for its owner, their plex.tv id for anyone else. */
  accountId: number;
  at: number;
}

/** The id a Plex server gives its owner, whatever theirs is on plex.tv. */
export const OWNER_ACCOUNT = 1;
const HISTORY_PAGE = 1000;

export class PlexServerClient {
  readonly baseUrl: string;
  private readonly clientId: string;
  private readonly token: string;

  constructor(url: string, clientId: string, token: string) {
    this.baseUrl = normalizeBaseUrl(url);
    this.clientId = clientId;
    this.token = token;
  }

  private get<T>(path: string, timeoutMs: number = TIMEOUT.read) {
    return requestJson<T>(SERVICE, `${this.baseUrl}${path}`, {
      headers: plexHeaders(this.clientId, this.token),
      timeoutMs,
    });
  }

  /**
   * Which server answers there. Plex tells anyone, so the token stays home: this is how Curatorr finds out whether an
   * address is the owner's server, before it sends one.
   */
  async identity(timeoutMs: number = TIMEOUT.quick): Promise<{ machineId: string; version: string }> {
    const body = await requestJson<any>(SERVICE, `${this.baseUrl}/identity`, {
      headers: plexHeaders(this.clientId),
      timeoutMs,
    });
    // Another app on that address may answer too: a helpful error, not a TypeError that reads as Curatorr's own.
    const id = body?.MediaContainer?.machineIdentifier;
    if (!id) throw notTheApp(SERVICE, this.baseUrl);
    return { machineId: String(id), version: String(body.MediaContainer.version ?? '') };
  }

  async movieLibraries(): Promise<PlexLibrary[]> {
    const body = await this.get<any>('/library/sections');
    return asArray<any>(body.MediaContainer?.Directory)
      .filter((d) => d.type === 'movie')
      .map((d) => ({ key: String(d.key), title: d.title }));
  }

  async movies(sectionKey: string): Promise<PlexItem[]> {
    const qs = new URLSearchParams({ type: '1', includeGuids: '1', ...UNUSED });
    const body = await this.get<any>(`/library/sections/${sectionKey}/all?${qs}`, TIMEOUT.listing);
    return asArray<any>(body.MediaContainer?.Metadata).map(toPlexItem);
  }

  /** Everything everyone played, the newest first. Plex only tells the owner about the others. */
  async history(): Promise<PlexPlay[]> {
    const plays = new Map<string, PlexPlay>();
    for (let start = 0; ; ) {
      const qs = new URLSearchParams({
        sort: 'viewedAt:desc',
        'X-Plex-Container-Start': String(start),
        'X-Plex-Container-Size': String(HISTORY_PAGE),
      });
      const body = await this.get<any>(`/status/sessions/history/all?${qs}`, TIMEOUT.listing);
      if (!body?.MediaContainer) throw notTheApp(SERVICE, this.baseUrl);
      const page = asArray<any>(body.MediaContainer.Metadata).map(toPlexPlay);
      const before = plays.size;
      for (const play of page) plays.set(play.id, play);
      // Until a page brings nothing new, as the server may send fewer than it was asked for, or everything at once.
      if (plays.size === before) return [...plays.values()];
      start += page.length;
    }
  }

  /** Marks an item watched for the user this client's token belongs to. */
  async scrobble(ratingKey: string) {
    await requestOk(SERVICE, `${this.baseUrl}/:/scrobble?${scrobbleQuery(ratingKey)}`, {
      headers: plexHeaders(this.clientId, this.token),
      timeoutMs: TIMEOUT.quick,
    });
  }

  /** Marks an item unwatched for the user this client's token belongs to. */
  async unscrobble(ratingKey: string) {
    await requestOk(SERVICE, `${this.baseUrl}/:/unscrobble?${scrobbleQuery(ratingKey)}`, {
      headers: plexHeaders(this.clientId, this.token),
      timeoutMs: TIMEOUT.quick,
    });
  }

  /** Full metadata for one item; includes the slug even when library listings leave it out. */
  async item(ratingKey: string, timeoutMs: number = TIMEOUT.probe): Promise<PlexItem | null> {
    const body = await this.get<any>(`/library/metadata/${encodeURIComponent(ratingKey)}`, timeoutMs);
    const m = asArray<any>(body.MediaContainer?.Metadata)[0];
    return m ? toPlexItem(m) : null;
  }
}

/** What a listing leaves out: most of its size, and none of what `toPlexItem` reads. */
const UNUSED = {
  excludeElements: 'Media,Genre,Country,Collection,Director,Writer,Role,Producer,Rating',
  excludeFields: 'summary,tagline',
};

const scrobbleQuery = (ratingKey: string) =>
  new URLSearchParams({ key: ratingKey, identifier: 'com.plexapp.plugins.library' }).toString();

/** The id in a modern-agent guid (`plex://movie/5d776825880197001ec967c8`), else null. */
function plexGuidId(guid: unknown): string | null {
  if (typeof guid !== 'string') return null;
  return /^plex:\/\/movie\/([0-9a-z]+)$/i.exec(guid)?.[1] ?? null;
}

export function toPlexItem(m: any): PlexItem {
  const ids = parseGuids([...asArray<any>(m.Guid).map((g) => g.id), m.guid]);
  return {
    ratingKey: String(m.ratingKey),
    title: m.title,
    year: m.year ?? null,
    viewCount: Number(m.viewCount ?? 0),
    lastViewedAt: m.lastViewedAt ? Number(m.lastViewedAt) * 1000 : null,
    // Only items matched by the modern "Plex Movie" agent have one.
    slug: typeof m.slug === 'string' && m.slug ? m.slug : null,
    plexGuid: plexGuidId(m.guid),
    ...ids,
  };
}

function toPlexPlay(m: any): PlexPlay {
  const text = (v: unknown) => (v == null || v === '' ? null : String(v));
  return {
    id: text(m.historyKey) ?? `${m.accountID}|${m.viewedAt}|${m.title}`,
    type: String(m.type ?? ''),
    ratingKey: text(m.ratingKey) ?? /^\/library\/metadata\/(\d+)/.exec(m.key ?? '')?.[1] ?? null,
    sectionKey: text(m.librarySectionID),
    title: String(m.title ?? ''),
    releaseYear: Number(/^\d{4}/.exec(m.originallyAvailableAt ?? '')?.[0]) || null,
    accountId: Number(m.accountID),
    at: Number(m.viewedAt) * 1000,
  };
}

// ---------------------------------------------------------------------------
// Plex Watchlist (per plex.tv user)
// ---------------------------------------------------------------------------

const WATCHLIST_PAGE = 100;
/** The longest Watchlist Curatorr reads. A longer one fails the read: cut short, it would look like removals. */
const WATCHLIST_MAX = 10_000;

/** The Plex guid ids of every movie on the user's Watchlist. */
export async function getWatchlist(clientId: string, userToken: string): Promise<string[]> {
  const ids: string[] = [];
  for (let start = 0; ; start += WATCHLIST_PAGE) {
    if (start >= WATCHLIST_MAX) throw new UpstreamError(SERVICE, `the Watchlist holds more than ${WATCHLIST_MAX} movies`);
    const qs = new URLSearchParams({
      type: '1',
      'X-Plex-Container-Start': String(start),
      'X-Plex-Container-Size': String(WATCHLIST_PAGE),
    });
    const body = await requestJson<any>(SERVICE, `${PLEX_HOSTS.discover}/library/sections/watchlist/all?${qs}`, {
      headers: plexHeaders(clientId, userToken),
    });
    const items = asArray<any>(body.MediaContainer?.Metadata);
    for (const m of items) {
      const id = plexGuidId(m.guid);
      if (id) ids.push(id);
    }
    // A short page is the last, and so is one that reaches the size Plex gives, when it gives one. A read cut short
    // would look like movies taken off the Watchlist.
    const total = Number(body.MediaContainer?.totalSize); // NaN without one
    if (items.length < WATCHLIST_PAGE || start + WATCHLIST_PAGE >= total) break;
  }
  return ids;
}

/** Adds a movie (by Plex guid id) to the user's Watchlist. */
export async function addToWatchlist(clientId: string, userToken: string, plexGuid: string) {
  await watchlistAction('addToWatchlist', clientId, userToken, plexGuid);
}

/** Removes a movie (by Plex guid id) from the user's Watchlist. */
export async function removeFromWatchlist(clientId: string, userToken: string, plexGuid: string) {
  await watchlistAction('removeFromWatchlist', clientId, userToken, plexGuid);
}

async function watchlistAction(action: string, clientId: string, userToken: string, plexGuid: string) {
  await requestOk(SERVICE, `${PLEX_HOSTS.discover}/actions/${action}?ratingKey=${encodeURIComponent(plexGuid)}`, {
    method: 'PUT',
    headers: plexHeaders(clientId, userToken),
    timeoutMs: TIMEOUT.quick,
  });
}

/**
 * Extracts TMDB/IMDb ids from Plex guids. Handles the modern agent
 * (`tmdb://603`, `imdb://tt0133093`) and legacy agents
 * (`com.plexapp.agents.themoviedb://603?lang=en`, `com.plexapp.agents.imdb://tt0133093?lang=en`).
 */
export function parseGuids(guids: (string | undefined | null)[]): { tmdbId: number | null; imdbId: string | null } {
  let tmdbId: number | null = null;
  let imdbId: string | null = null;
  for (const guid of guids) {
    if (!guid) continue;
    const tmdb = /(?:^tmdb|themoviedb):\/\/(\d+)/.exec(guid);
    if (tmdb && tmdbId == null) tmdbId = Number(tmdb[1]);
    const imdb = /(tt\d+)/.exec(guid);
    if (imdb && imdbId == null && /imdb/.test(guid)) imdbId = imdb[1]!;
  }
  return { tmdbId, imdbId };
}

/**
 * Links that open a movie in Plex.
 *
 * - `web`: Plex Web, straight to the item on this server (desktop).
 * - `app`: the mobile apps. The redesigned apps ignore the old `plex://preplay` deep link
 *   (they open on Home), but they claim `watch.plex.tv/movie/<slug>` as a universal/app link
 *   and show its details page, which lists this server as a place to play it. Movies without a
 *   slug (legacy metadata agents) fall back to `plex://preplay`, which older apps still honour.
 */
export function plexLinks(machineId: string, ratingKey: string, slug?: string | null) {
  const key = encodeURIComponent(`/library/metadata/${ratingKey}`);
  return {
    web: `https://app.plex.tv/desktop/#!/server/${machineId}/details?key=${key}`,
    app: slug
      ? `https://watch.plex.tv/movie/${encodeURIComponent(slug)}`
      : `plex://preplay/?metadataKey=${key}&metadataType=1&server=${machineId}`,
  };
}

/** Candidate URLs for reaching a server from inside the container, best first. */
export function connectionCandidates(server: PlexServer): { url: string; local: boolean; relay: boolean }[] {
  const out: { url: string; local: boolean; relay: boolean }[] = [];
  const seen = new Set<string>();
  const add = (url: string, local: boolean, relay: boolean) => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push({ url, local, relay });
  };
  const sorted = [...server.connections].sort((a, b) => Number(b.local) - Number(a.local) || Number(a.relay) - Number(b.relay));
  for (const c of sorted) {
    if (c.local && !c.relay) add(`http://${c.address}:${c.port}`, true, false);
    add(c.uri, c.local, c.relay);
  }
  return out;
}
