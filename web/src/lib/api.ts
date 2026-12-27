import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  APP_HEADER,
  WRONG_AFTER,
  type AppStatus,
  type Criteria,
  type Deciding,
  type DecidingAction,
  type DecidingResponse,
  type ErrorFlags,
  type FeedbackKind,
  type FeedbackResponse,
  type GenreChoice,
  type HiddenMovie,
  type LikeSeed,
  type ListedMovie,
  type Pick,
  type Profile,
  type ProfileChoice,
  type RecommendationsResponse,
  type SettingsResponse,
  type UndoResponse,
  type WatchlistRemoval,
  type WhichSeenMovie,
  type WhyResponse,
  type WizardOptionsResponse,
  type WizardStep,
  type WrongReason,
  type YearReviewResponse,
} from '@curatorr/shared';
import { PICTURE, sized, warmImages } from './pictures';
import { readStored, writeStored } from './storage';

export type { PlexServerOption, ServerLibrary, ServerSyncResult, SettingsResponse } from '@curatorr/shared';
import { withQuery } from './url';

export class ApiError extends Error {
  readonly status: number;
  /** The answer's flags, which the app acts on (needPin, needProfile…). */
  readonly data: ErrorFlags & { error?: string };

  constructor(status: number, message: string, data: ErrorFlags & { error?: string } = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Where the browser goes to sign in to a proxy in front of Curatorr: any address the app doesn't serve itself. */
export const PROXY_SIGN_IN = '/api/signin';

/** Something in front of Curatorr answered instead of it, and wants a sign-in of its own (Authelia, Authentik…). */
export class ProxySignInError extends ApiError {
  constructor(status: number) {
    super(status, 'Something in front of Curatorr, like a proxy, wants you to sign in first.');
  }
}

/** Curatorr didn't answer in time, like an address that leads nowhere from the network the phone is on. */
export const isTimeout = (err: unknown) => err instanceof DOMException && err.name === 'TimeoutError';

/** True when the server could not be reached at all (offline, container down), or didn't answer in time. */
export const isNetworkError = (err: unknown) => err instanceof TypeError || isTimeout(err);

/**
 * How long a read waits for an answer. Away from home, Curatorr's address can lead nowhere, and a request would wait
 * for minutes. Changes wait as long as they take, since they may already have been made.
 */
const READ_TIMEOUT_MS = 15_000;

const STATUS = '/api/status';

let signedOut: () => void = () => {};

/**
 * What to do when an answer says the device has no profile any more (its cookie expired, or the profile was removed),
 * setup isn't complete, or a proxy wants a sign-in: reads and changes alike.
 */
export function whenSignedOut(fn: () => void) {
  signedOut = fn;
}

/** `timeout`: how long to wait for an answer, in ms; null waits as long as it takes. Reads default to READ_TIMEOUT_MS. */
export async function api<T>(
  path: string,
  init: { method?: string; json?: unknown; keepalive?: boolean; timeout?: number | null } = {},
): Promise<T> {
  const method = init.method ?? (init.json !== undefined ? 'POST' : 'GET');
  const timeout = init.timeout === undefined ? (method === 'GET' ? READ_TIMEOUT_MS : null) : init.timeout;
  const signal = timeout ? AbortSignal.timeout(timeout) : undefined;
  // Some browsers report the timeout as a plain abort: say what happened the same way everywhere.
  const timedOut = () => new DOMException("Curatorr didn't answer in time", 'TimeoutError');
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(init.json !== undefined && { 'content-type': 'application/json' }),
        ...(method !== 'GET' && { [APP_HEADER]: '1' }),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      keepalive: init.keepalive,
      signal,
      // Curatorr's API never redirects. A proxy does, to a sign-in on an address of its own, which can't be read from
      // here: following it would look like Curatorr can't be reached.
      redirect: 'manual',
    });
  } catch (err) {
    throw signal?.aborted ? timedOut() : err;
  }
  let data: Record<string, unknown> | null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // An answer cut off by the timeout isn't somebody else's.
    if (signal?.aborted) throw timedOut();
    // Curatorr always answers in JSON: this is a proxy's own page, say. Taken for an answer, it would show an empty app.
    data = null;
  }
  if (data === null && (res.ok || res.type === 'opaqueredirect' || res.status === 401 || res.status === 403)) {
    // The app offers the sign-in going by its status, which finds out the same.
    if (path !== STATUS) signedOut();
    throw new ProxySignInError(res.status);
  }
  if (!res.ok) {
    if (data?.needProfile || data?.needSetup) signedOut();
    const message = data?.error ?? `Curatorr isn't answering right now (error ${res.status}).`;
    throw new ApiError(res.status, String(message), data ?? {});
  }
  return data as T;
}

export const errorMessage = (err: unknown) =>
  isNetworkError(err) ? "Can't reach Curatorr. Check your connection." : err instanceof Error ? err.message : String(err);

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * The launch screen waits this long for the status before saying Curatorr can't be reached. It's quick to answer at
 * home, so a longer wait means the phone is somewhere the address doesn't lead.
 */
const STATUS_TIMEOUT_MS = 6_000;

/** Whether this device had a profile when the app last asked: what the next launch loads first (loadFirstScreen). */
const HAD_PROFILE = 'curatorr:hadProfile';

/** Where storage is blocked, the next launch loads its first screen after the status, as it would anyway. */
function rememberProfile(status: AppStatus) {
  writeStored(HAD_PROFILE, status.profile ? '1' : '0');
}

/**
 * Every query's key starts here, so the screens, what loads them ahead and what refreshes them after a change all name
 * the same thing. The picking keys are prefixes: each question, list of picks and search adds its own parts.
 */
export const keys = {
  status: ['status'],
  profiles: ['profiles'],
  settings: ['settings'],
  plexServers: ['plex-servers'],
  wizard: ['wizard'],
  recommendations: ['recommendations'],
  like: ['like'],
  hidden: ['hidden'],
  genres: ['genres'],
  why: ['why'],
  whichSeen: ['which-seen'],
  wrong: ['wrong'],
  yearReview: ['year-review'],
  deciding: ['deciding'],
  decidingMovies: ['deciding-movies'],
} as const;

/**
 * What the profile picks from, besides the picks themselves: the questions, "Something like…"'s seeds, its lists, the
 * genres it ruled out, why a movie isn't offered, and what else there is once they say what's wrong with the picks. And
 * its year in review, which what it says of a movie changes too.
 */
const QUESTION_KEYS = [keys.wizard, keys.like, keys.hidden, keys.genres, keys.why, keys.wrong, keys.yearReview];

/**
 * After a mark (Seen it, Never, Watchlist) or its Undo, or on a new evening: the questions' counts, "Something like…"'s
 * recently watched and the profile's lists change, and so do picks loaded ahead. Questions stay cached to show at once
 * on the way back, then refresh; a pick on screen keeps its list until it closes.
 */
export function refreshQuestions(qc: QueryClient) {
  for (const key of QUESTION_KEYS) void qc.invalidateQueries({ queryKey: key });
  qc.removeQueries({ queryKey: keys.recommendations, type: 'inactive' });
}

/**
 * After a library sync or a change to how picks work (Settings → Picks, or a genre ruled out): what's offered changes,
 * so questions not on screen are dropped rather than shown with old answers first, and the one on screen refreshes.
 */
export function afterLibraryChange(qc: QueryClient) {
  qc.removeQueries({ queryKey: keys.wizard, type: 'inactive' });
  refreshQuestions(qc);
}

/**
 * After the device's picking has been away a while, or the media server had news of what someone watched: everything
 * it picks from, and the picks on screen too.
 */
export function refreshPicking(qc: QueryClient) {
  for (const key of [...QUESTION_KEYS, keys.recommendations]) void qc.invalidateQueries({ queryKey: key });
}

/**
 * After a change to who may do what: an administrator signed in or out, setup finished, or a profile got or lost a PIN.
 * The status, Settings and the profiles (which are locked here) follow, and whose answers "Why isn't this offered?" has.
 */
export function afterAccessChange(qc: QueryClient) {
  return Promise.all([keys.status, keys.settings, keys.profiles, keys.why].map((key) => qc.invalidateQueries({ queryKey: key })));
}

export function useStatus() {
  return useQuery({
    queryKey: keys.status,
    queryFn: async () => {
      const status = await api<AppStatus>(STATUS, { timeout: STATUS_TIMEOUT_MS });
      rememberProfile(status);
      return status;
    },
    refetchInterval: (q) => (q.state.data?.library.syncing || q.state.data?.history.reading ? 2_000 : false),
    refetchOnWindowFocus: true,
    // Many components read the status; refetching on each mount would also bounce the
    // "can't reach Curatorr" screen back to the splash in a loop while offline.
    refetchOnMount: false,
    retryOnMount: false,
  });
}

export const profilesQuery = queryOptions({
  queryKey: keys.profiles,
  queryFn: () => api<ProfileChoice[]>('/api/profiles'),
});

export function useProfiles() {
  return useQuery(profilesQuery);
}

// Each query's options live in one place, so loading a screen ahead of time uses the very key the screen reads.

/** The questions are kept a while after leaving them, so coming back from a pick shows them at once. */
const KEEP_QUESTIONS = 30 * 60_000;
/**
 * Long enough that a question loaded ahead still counts when it's tapped after a while: only marks (which refresh the
 * questions) and library syncs change the answers.
 */
const FRESH_QUESTIONS = 5 * 60_000;
/** About a screenful of a question's pictures: what starts loading as it opens. */
const FIRST_PICTURES = 18;

export const wizardQuery = (step: WizardStep, criteria: Criteria) =>
  queryOptions({
    queryKey: [...keys.wizard, step, criteria],
    queryFn: () => api<WizardOptionsResponse>(withQuery(`/api/wizard/${step}`, { ...criteria })),
    staleTime: FRESH_QUESTIONS,
    gcTime: KEEP_QUESTIONS,
  });

/**
 * The size a question shows its answers' pictures at: the first question's tiles, the themes' poster fans (PosterFan
 * sizes every fan to PICTURE.fan), the mood cards as stored. The screens and what loads them ahead both go through
 * here, so what's loaded ahead is what shows.
 */
export const questionPicture = <T extends string | undefined>(step: WizardStep, url: T): T =>
  step === 'genre' ? sized(url, PICTURE.tile) : step === 'theme' ? sized(url, PICTURE.fan) : url;

/** The pictures a question shows first: the posters "How was it?" asks about, the shortcuts', then the answers'. */
export const firstPictures = (d: WizardOptionsResponse) => [
  ...(d.howWasIt ?? []).map((q) => sized(q.movie.posterUrl, PICTURE.fan)),
  ...[...(d.shelves ?? []), ...d.options]
    .flatMap((o) => o.images)
    .slice(0, FIRST_PICTURES)
    .map((url) => questionPicture(d.step, url)),
];

export function useWizardOptions(step: WizardStep, criteria: Criteria) {
  return useQuery(wizardQuery(step, criteria));
}

/** With `like` (a movie id), picks resemble that movie instead of matching the answers. */
export const recommendationsQuery = (criteria: Criteria, like?: string | null) =>
  queryOptions({
    queryKey: [...keys.recommendations, criteria, like ?? null],
    queryFn: () =>
      api<RecommendationsResponse>(withQuery('/api/recommendations', { ...criteria, like })),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

export function useRecommendations(criteria: Criteria, like?: string | null) {
  return useQuery(recommendationsQuery(criteria, like));
}

/**
 * What can be wrong with those picks, going by the movies passed on (their ids), once there are enough of them. None
 * when it can't be read: it's only an offer. The answer from the pass before stays until the next one is in.
 */
export function useWrongReasons(criteria: Criteria, like: string | null, passed: number[]): WrongReason[] {
  const enabled = passed.length >= WRONG_AFTER;
  const { data } = useQuery({
    queryKey: [...keys.wrong, criteria, like, passed],
    queryFn: () => api<WrongReason[]>(withQuery('/api/wrong', { ...criteria, like, passed: passed.join() })),
    enabled,
    placeholderData: keepPreviousData,
  });
  return (enabled && data) || [];
}

/** Movies to start "Something like…" from: recently watched, or titles matching `q`. */
export const likeSeedsQuery = (q: string) =>
  queryOptions({
    queryKey: [...keys.like, q],
    queryFn: () => api<LikeSeed[]>(withQuery('/api/like', { q })),
    staleTime: 60_000,
    // The genre question waits for these (for the "Something like…" card's posters).
    gcTime: KEEP_QUESTIONS,
  });

export function useLikeSeeds(q: string, enabled = true) {
  return useQuery({
    ...likeSeedsQuery(q),
    // Keep the last results on screen while the next search loads.
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * `keepalive` lets the request finish while the page is being left (e.g. opening the media server).
 * Watching together, `profileIds` says who Seen it, Never or Watchlist is for, and who said how a movie was; the rest
 * is for everyone. `longAgo` is for a Seen it that doesn't say when. `ids` are the rows saved, one per person.
 */
export function sendFeedback(
  movieId: number,
  kind: FeedbackKind,
  { keepalive, ...opts }: { keepalive?: boolean; profileIds?: number[]; longAgo?: boolean } = {},
) {
  // What's left out, or undefined, isn't sent.
  return api<FeedbackResponse>('/api/feedback', { json: { movieId, kind, ...opts }, keepalive });
}

export function undoFeedback(id: number) {
  return api<UndoResponse>('/api/feedback/' + id, { method: 'DELETE' });
}

/** Takes a movie off Seen it or Never, with every mark of it: Undo leaves the ones from evenings before. */
export function restoreMark(id: number) {
  return api<UndoResponse>(`/api/feedback/${id}?all=1`, { method: 'DELETE' });
}

/**
 * Undoes a mark saved for several people. `left` are the rows still there, to try again: those the media server didn't
 * answer for, and those Curatorr itself didn't, with its `error`.
 */
export async function undoAll(ids: number[]): Promise<{ left: number[]; error?: unknown }> {
  const results = await Promise.allSettled(ids.map(undoFeedback));
  const rejected = results.find((r) => r.status === 'rejected');
  return {
    left: ids.filter((_, i) => {
      const r = results[i]!;
      return r.status === 'rejected' || r.value.server === 'failed';
    }),
    error: rejected?.reason,
  };
}

/**
 * Takes a movie off the watchlist, and the media server's; watching together, off the watchlists of whoever
 * `profileIds` names. `onWatchlistOf` says who among those watching still has it there.
 */
export function removeFromWatchlist(movieId: number, profileIds?: number[]) {
  return api<WatchlistRemoval>(`/api/watchlist/${movieId}`, {
    method: 'DELETE',
    json: profileIds ? { profileIds } : undefined,
  });
}

export function useHidden() {
  return useQuery({ queryKey: keys.hidden, queryFn: () => api<HiddenMovie[]>('/api/hidden') });
}

/** The library's genres, and which of them the profile never wants to be offered. */
export function useGenres() {
  return useQuery({ queryKey: keys.genres, queryFn: () => api<GenreChoice[]>('/api/genres') });
}

/** Rules a genre out for the profile, or lets it back in. */
export const saveRuledOut = (genre: string, ruledOut: boolean) =>
  api<GenreChoice[]>('/api/genres', { method: 'PUT', json: { genre, ruledOut } });

/** The library's movies matching `q`, to ask why one isn't offered. */
export function useWhySearch(q: string) {
  return useQuery({
    queryKey: [...keys.why, 'search', q],
    queryFn: () => api<ListedMovie[]>(withQuery('/api/why', { q })),
    placeholderData: keepPreviousData,
    enabled: q !== '',
  });
}

/** What keeps a movie out of the picks, or where it ranks. */
export function useWhy(movieId: number) {
  return useQuery({ queryKey: [...keys.why, movieId], queryFn: () => api<WhyResponse>(`/api/why/${movieId}`) });
}

/**
 * The movies to tick in "Which have you seen?", or those matching `q`. The list stays as it was while the page is open,
 * so nothing moves under the finger, and the next visit starts from the movies that are left.
 */
export function useWhichSeen(q: string, enabled = true) {
  return useQuery({
    queryKey: [...keys.whichSeen, q],
    queryFn: () => api<WhichSeenMovie[]>(withQuery('/api/which-seen', { q })),
    staleTime: Infinity,
    gcTime: 0,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Keeps the card for "Which have you seen?" off the profile's first question. */
export const closeWhichSeen = () => api<{ ok: true }>('/api/which-seen/close', { method: 'POST', json: {} });

/** What the profile watched in `year`, or in the latest year there's a review of. */
export const yearReviewQuery = (year?: number) =>
  queryOptions({
    queryKey: [...keys.yearReview, year ?? 'latest'],
    queryFn: () => api<YearReviewResponse>(withQuery('/api/year-review', { year })),
    staleTime: FRESH_QUESTIONS,
  });

export function useYearReview(year?: number) {
  const qc = useQueryClient();
  return useQuery({
    ...yearReviewQuery(year),
    // Settings has the latest year already, so it opens at once from there.
    placeholderData: () => {
      const there = qc.getQueryData(yearReviewQuery().queryKey);
      return year && there?.review?.year === year ? there : undefined;
    },
  });
}

/** Keeps the card for this year's review off the profile's first question. */
export const sawYearReview = (year: number) =>
  api<{ ok: true }>('/api/year-review/seen', { method: 'POST', json: { year } });

/** Everything below depends on who is watching. */
function newViewers(qc: QueryClient) {
  for (const key of [...QUESTION_KEYS, keys.recommendations]) qc.removeQueries({ queryKey: key });
  // The first question loads before the screen changes. The new status comes after it, since on "Who's watching?"
  // at / it's what changes the screen.
  return loadFirstQuestion(qc).then(() => qc.invalidateQueries({ queryKey: keys.status }));
}

/**
 * The first question, and the "Something like…" posters it waits for, with their pictures starting as soon as they're
 * known. A failure is left for the screen to show.
 */
function loadFirstQuestion(qc: QueryClient) {
  const question = qc.fetchQuery(wizardQuery('genre', {})).then((d) => warmImages(firstPictures(d), 'high'));
  const seeds = qc.fetchQuery(likeSeedsQuery('')).then((s) => {
    const posters = s.flatMap((m) => (m.posterUrl ? [sized(m.posterUrl, PICTURE.fan)] : [])).slice(0, 3);
    warmImages(posters, 'high');
  });
  return Promise.all([question, seeds].map((p) => p.catch(() => {})));
}

/**
 * At launch, the first screen loads alongside the status instead of after it: the first question when this device had
 * a profile last time, "Who's watching?" otherwise. A guess that's wrong (the profile is gone) only costs a request.
 */
export function loadFirstScreen(qc: QueryClient) {
  const had = readStored(HAD_PROFILE);
  if (had === '1') void loadFirstQuestion(qc);
  else if (had === '0') void qc.prefetchQuery(profilesQuery);
}

export function useSelectProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, pin }: { id: number; pin?: string }) =>
      api<Profile>(`/api/profiles/${id}/select`, { json: pin ? { pin } : {} }),
    onSuccess: () => newViewers(qc),
  });
}

/** Watching together tonight. A protected profile answers 403 `needPin` with its `profileId`; retry with its PIN. */
export function useSelectTogether() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, pin }: { ids: number[]; pin?: { id: number; pin: string } }) =>
      api<Profile[]>('/api/profiles/together', { json: pin ? { ids, pin } : { ids } }),
    onSuccess: () => newViewers(qc),
  });
}

// ---------------------------------------------------------------------------
// Decide from every phone
// ---------------------------------------------------------------------------

/** How often a phone asks what the others did: while deciding, and on any other screen, where it may be asked along. */
const DECIDING_MS = 1_500;
const ASKED_ALONG_MS = 5_000;
/** And while Curatorr doesn't answer. */
const DECIDING_RETRY_MS = 30_000;

const decidingKey = (profileId: number | undefined) => [...keys.deciding, profileId ?? null];

/** What this phone's profile is deciding along on, or was picked for. Phones in the background don't ask. */
export function useDeciding({ often = false } = {}) {
  const { data: status } = useStatus();
  const profileId = status?.profile?.id;
  return useQuery({
    queryKey: decidingKey(profileId),
    queryFn: () => api<DecidingResponse>('/api/deciding'),
    enabled: Boolean(profileId && status?.setupComplete),
    refetchInterval: (q) => (q.state.status === 'error' ? DECIDING_RETRY_MS : often ? DECIDING_MS : ASKED_ALONG_MS),
    refetchOnWindowFocus: true,
  });
}

/** The movies dealt so far. They only change with the round. */
export function useDecidingMovies(d: Deciding | null | undefined) {
  return useQuery({
    queryKey: [...keys.decidingMovies, d?.id, d?.round],
    queryFn: () => api<Pick[]>(`/api/deciding/${d!.id}/movies`),
    enabled: Boolean(d),
    staleTime: Infinity,
  });
}

/** Shows what the server answered, over an older answer that may still be on its way. */
async function showDeciding(qc: QueryClient, answer: DecidingResponse) {
  const key = decidingKey(qc.getQueryData<AppStatus>(keys.status)?.profile?.id);
  await qc.cancelQueries({ queryKey: key });
  qc.setQueryData(key, answer);
}

/** Deals the picks for these answers, or like that movie, to everyone watching together. */
export async function dealMovies(qc: QueryClient, criteria: Criteria, like: string | null) {
  const answer = await api<DecidingResponse>(withQuery('/api/deciding', { ...criteria, like }), { method: 'POST' });
  await showDeciding(qc, answer);
}

/** Does something while deciding along. When it's over by then, the screen finds out and says so. */
export async function decide(qc: QueryClient, id: string, action: DecidingAction, { keepalive = false } = {}) {
  try {
    await showDeciding(qc, await api<DecidingResponse>(`/api/deciding/${id}`, { json: action, keepalive }));
  } catch (err) {
    if (isOver(err)) void qc.invalidateQueries({ queryKey: keys.deciding });
    throw err;
  }
}

/** Called off, or replaced by another one. */
export const isOver = (err: unknown) => err instanceof ApiError && err.status === 404;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function useSettings(enabled: boolean) {
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => api<SettingsResponse>('/api/settings'),
    enabled,
    refetchInterval: (q) => (q.state.data?.sync.syncing ? 2_000 : false),
    // Back from Radarr after pressing Test, its call shows without a reload.
    refetchOnWindowFocus: true,
  });
}

