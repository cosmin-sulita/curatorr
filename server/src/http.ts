import type { ErrorFlags } from '@curatorr/shared';

/** An error that maps directly to an HTTP response, with flags the app acts on. */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly details?: ErrorFlags;

  constructor(statusCode: number, message: string, details?: ErrorFlags) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

/** A failure talking to Radarr, Plex, plex.tv, Jellyfin or Seerr. */
export class UpstreamError extends Error {
  readonly service: string;
  readonly status?: number;

  constructor(service: string, message: string, status?: number) {
    super(`${service}: ${message}`);
    this.service = service;
    this.status = status;
  }
}

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/**
 * The saved API key when a form leaves it out, but only for the address it was saved with: a key
 * must never be sent to a new address that only came with the form.
 */
export function savedKeyFor(saved: { url: string; apiKey: string } | null, url: string): string | undefined {
  return saved && saved.url === normalizeBaseUrl(url) ? saved.apiKey : undefined;
}

/** What the usual network errors mean; any other says its code and Node's own words. */
const NETWORK_ERRORS: Record<string, string> = {
  ECONNREFUSED: 'nothing answers at that address',
  ENOTFOUND: "there's no such name on this network",
  EAI_AGAIN: "there's no such name on this network",
  EHOSTUNREACH: "there's no way to that address from here",
  ENETUNREACH: "there's no way to that address from here",
  ETIMEDOUT: "it didn't answer in time",
  UND_ERR_CONNECT_TIMEOUT: "it didn't answer in time",
  ECONNRESET: 'it closed the connection',
  UND_ERR_SOCKET: 'it closed the connection',
  DEPTH_ZERO_SELF_SIGNED_CERT: "its certificate isn't one Curatorr can trust",
  SELF_SIGNED_CERT_IN_CHAIN: "its certificate isn't one Curatorr can trust",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "its certificate isn't one Curatorr can trust",
  ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
  CERT_HAS_EXPIRED: 'its certificate has expired',
  ERR_SSL_WRONG_VERSION_NUMBER: "it doesn't use https: try http://",
  ERR_SSL_PACKET_LENGTH_TOO_LONG: "it doesn't use https: try http://",
};

function describeNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return "it didn't answer in time";
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  if (!cause?.code) return cause?.message ?? err.message;
  const known = NETWORK_ERRORS[cause.code];
  return known ? `${known} (${cause.code})` : `${cause.code}${cause.message ? ` (${cause.message})` : ''}`;
}

/** The error for an address that didn't answer, or stopped halfway, in words for Settings. */
function unreachable(service: string, url: string, err: unknown) {
  const { origin, hostname, protocol, port } = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(hostname);
  const example = `${protocol}//192.168.1.10${port && `:${port}`}`;
  const hint = local
    ? `. In Docker, localhost is Curatorr's own container: use the computer's address, like ${example}`
    : '';
  return new UpstreamError(service, `could not reach ${origin}: ${describeNetworkError(err)}${hint}`);
}

/** The error for something that answers there, but isn't what Curatorr expects: another app, or a sign-in page. */
export const notTheApp = (service: string, url: string) =>
  new UpstreamError(
    service,
    `${new URL(url).origin} answered, but not as ${service}. Check the address, and whether something in front of it asks to sign in`,
  );

/** How long Curatorr waits for Radarr, Plex, plex.tv, Jellyfin or Seerr, by what it asks. */
export const TIMEOUT = {
  /** A mark, a sign-out, or a quick look at an address: someone is waiting on it. */
  quick: 5_000,
  /** One of a Plex server's addresses tried during setup, or a movie's Plex ids: several go at once. */
  probe: 4_000,
  /** An ordinary read. */
  read: 15_000,
  /** A whole library, which a big one takes a while to send. */
  listing: 120_000,
} as const;

export async function request(
  service: string,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = TIMEOUT.read, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw unreachable(service, url, err);
  }
  if (!res.ok) {
    const hint = res.status === 401 ? 'unauthorized (check the API key / token)' : `HTTP ${res.status}`;
    const detail = errorDetail(await res.text().catch(() => ''));
    throw new UpstreamError(service, detail ? `${hint}: ${detail}` : hint, res.status);
  }
  return res;
}

/**
 * For a call whose answer says nothing beyond succeeding (a mark, a sign-out): its body is let go at once, rather than
 * holding the connection until it's garbage-collected.
 */
export async function requestOk(service: string, url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const res = await request(service, url, init);
  await res.body?.cancel();
}

/** Pulls a readable message out of an error body; ignores empty JSON and HTML pages. */
function errorDetail(body: string): string {
  const text = body.trim();
  if (!text || text.startsWith('<')) return '';
  try {
    const json = JSON.parse(text);
    const message = json?.message ?? json?.error ?? json?.errors?.[0]?.message;
    return typeof message === 'string' ? message.slice(0, 200) : '';
  } catch {
    return text.slice(0, 200);
  }
}

export async function requestJson<T>(service: string, url: string, init?: RequestInit & { timeoutMs?: number }) {
  const res = await request(service, url, init);
  try {
    return (await res.json()) as T;
  } catch (err) {
    throw err instanceof SyntaxError ? notTheApp(service, url) : unreachable(service, url, err);
  }
}
