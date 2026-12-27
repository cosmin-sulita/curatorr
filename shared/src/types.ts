import type { STEP_ORDER } from './taxonomy.ts';

/** The app sends this with every change. Another site's page can't: browsers would ask Curatorr first, which says no. */
export const APP_HEADER = 'x-curatorr';

/** Tag strengths keyed by theme/mood id. Higher means a stronger signal. */
export type TagScores = Record<string, number>;

export interface Ratings {
  /** Rotten Tomatoes tomatometer, 0-100. */
  rt: number | null;
  /** IMDb user rating, 0-10. */
  imdb: number | null;
  /** TMDB user rating, 0-10. */
  tmdb: number | null;
  /** Metacritic metascore, 0-100. */
  metacritic: number | null;
}

/** A movie as stored by Curatorr (synced from Radarr). */
export interface Movie {
  id: number; // Radarr movie id
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  year: number | null;
  overview: string;
  runtime: number | null; // minutes
  certification: string | null;
  genres: string[];
  keywords: string[];
  themes: TagScores;
  moods: TagScores;
  ratings: Ratings;
  /** How many people rated it on IMDb, which says how well known it is. */
  votes: number | null;
  posterUrl: string | null;
  fanartUrl: string | null;
  trailerId: string | null;
  plexRatingKey: string | null;
  /** watch.plex.tv slug: null = not looked up yet, '' = Plex has none (legacy agent). */
  plexSlug: string | null;
  /** Plex metadata id from the item's `plex://movie/<id>` guid (same null/'' convention). */
  plexGuid: string | null;
  /** The movie's item id in Jellyfin. */
  jellyfinId: string | null;
  /** The Radarr/TMDB collection the movie belongs to, if any. */
  saga: Saga | null;
  /** When Radarr added the movie: for a request, often long before its release. */
  addedAt: string | null;
  /** When the movie's file arrived (Radarr imported it). The first one seen: an upgrade brings a new file. */
  arrivedAt: string | null;
}

/** A movie's place in its collection. Parts count every movie in it, owned or not, by release. */
export interface Saga {
  id: number; // TMDB collection id
  title: string;
  part: number;
  parts: number;
}

/** The answers to "How was it?" about a movie someone watched: Loved it, Fine and Not for me. */
export const VERDICT_KINDS = ['loved', 'fine', 'disliked'] as const;
export type VerdictKind = (typeof VERDICT_KINDS)[number];
export const isVerdict = (kind: FeedbackKind): kind is VerdictKind => (VERDICT_KINDS as readonly string[]).includes(kind);

/** What it gets back: an answer, or its ✕ (`dismissed`), which only says not to ask again. One per person and movie. */
export const REPLY_KINDS = [...VERDICT_KINDS, 'dismissed'] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];
export const isReply = (kind: FeedbackKind): kind is ReplyKind => (REPLY_KINDS as readonly string[]).includes(kind);

/** What the profile did with a pick, and what it said of a movie. `later` is the Watchlist button's internal name. */
export const FEEDBACK_KINDS = ['shown', 'skipped', 'seen', 'never', 'accepted', 'later', ...REPLY_KINDS] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** The marks: kept until undone, listed in Settings, and saved for whoever the "For whom?" sheet names. */
export const MARK_KINDS = ['seen', 'never', 'later'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
export const isMark = (kind: FeedbackKind): kind is MarkKind => (MARK_KINDS as readonly string[]).includes(kind);

export interface FeedbackEvent {
  movieId: number;
  kind: FeedbackKind;
  createdAt: number; // epoch ms
  /** Curatorr made the mark on the media server too, e.g. "Seen it" marked the movie watched there at this moment. */
  serverSynced?: boolean;
  /** A "Seen it" from "Which have you seen?": it says they've seen the movie, but not when, so it was long ago. */
  longAgo?: boolean;
}

export type RestrictionProfile = 'little_kid' | 'older_kid' | 'teen' | null;

/** The media server Curatorr reads profiles and watch history from, and opens picks in. */
export type MediaServer = 'plex' | 'jellyfin';

export interface Profile {
  id: number;
  name: string;
  /** Null when the person has no photo of their own; the UI draws a blobatar instead. */
  avatarUrl: string | null;
  isAdmin: boolean;
  restrictionProfile: RestrictionProfile;
  pinProtected: boolean;
  /** True once Curatorr can read this profile's watch history: with Plex, once it holds a token for it. */
  linked: boolean;
}

/** One of the library's genres in Settings, and whether the profile never wants to be offered it. */
export interface GenreChoice {
  id: string;
  /** How many movies in the library have it, of those the profile may see. */
  movies: number;
  ruledOut: boolean;
}

/**
 * Something that keeps a movie out of the usual picks. `who` holds the ids of the profiles it goes for, `at` is when
 * they said or did it, the last time.
 */
export type WhyReason =
  | { kind: 'never' | 'disliked'; who: number[]; at: number }
  | {
      kind: 'seen';
      people: SeenBy[];
      /**
       * It only ever comes back on a shortcut: everyone picking has seen it, and the usual picks have no watched movies,
       * or someone marked it "Seen it".
       */
      shortcut: boolean;
      /** When it can come back, if this is all that keeps it out and it does. */
      from: number | null;
      /** The shortcut that offers it now. */
      on: string | null;
    }
  | { kind: 'genre'; who: number[]; genre: string }
  /** An earlier part of its saga that comes first. */
  | { kind: 'saga'; first: ListedMovie }
  /**
   * What they can open on the media server leaves it out, or, while that isn't known, its age rating does. `unread`:
   * Curatorr hasn't read yet what they can open.
   */
  | { kind: 'limits'; who: number[]; limit: 'library' | 'rating' | 'unread' }
  /** The media server doesn't have it. */
  | { kind: 'server' };

/** Someone who has seen a movie: whether they watched it, and when if that's known, and when they marked it "Seen it". */
export interface SeenBy {
  id: number;
  watched: boolean;
  at: number | null;
  marked: number | null;
}

/** Something that makes a movie rank lower tonight, though it can come up. */
export type WhyLower =
  /** "Not tonight". `tonight`: it waits behind the others until 4 am. */
  | { kind: 'skipped'; at: number; times: number; until: number; tonight: boolean }
  | { kind: 'shown'; evenings: number }
  /** Some of those picking have seen it. */
  | { kind: 'seen'; who: number[] }
  | { kind: 'taste' }
  | { kind: 'ratings'; critics: number | null; audience: { site: 'IMDb' | 'TMDB'; score: number } | null };

/**
 * Where a movie ranks tonight, from 1, among the ones that can come up, and in the genre where it does best, if picking
 * that would show it.
 */
export interface WhyPlace {
  at: number;
  of: number;
  best: { genre: string; at: number; of: number } | null;
  lower: WhyLower[];
}

/** What keeps a movie from these profiles picking together, or from one on its own; its place when nothing does. */
export interface WhyAnswer {
  people: { id: number; name: string }[];
  reasons: WhyReason[];
  place: WhyPlace | null;
}

/** GET /api/why/:movieId. The first answer is for whoever is picking on this device; administrators get everyone's. */
export interface WhyResponse {
  movie: ListedMovie & { certification: string | null };
  answers: WhyAnswer[];
}

/** What was wrong with the picks before ("What's wrong with these?"), which the next ones leave out (see wrong.ts). */
export interface PickLimits {
  /** Too long: no longer than this answer to the time question. */
  under?: string | null;
  /** Too heavy. */
  heavy?: 'no' | null;
  /** Too old: nothing from before this year. */
  from?: number | null;
}

/** Something that was wrong with the picks, and what saying so sets. */
export interface WrongReason {
  id: 'long' | 'heavy' | 'old';
  limits: PickLimits;
}

/** Answers collected by the wizard. `null`/undefined means "any". */
export interface Criteria extends PickLimits {
  genre?: string | null;
  theme?: string | null;
  mood?: string | null;
  time?: string | null;
  /** A shortcut on the first question instead of the answers: what just arrived, or the season's movies. */
  shelf?: string | null;
}

export type WizardStep = (typeof STEP_ORDER)[number];

export interface WizardOption {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  count: number;
  /** Backdrop/poster URLs used to decorate the option card. */
  images: string[];
  color?: string;
}

export interface WizardOptionsResponse {
  step: WizardStep;
  /** Number of eligible movies matching the criteria so far. */
  total: number;
  options: WizardOption[];
  /** True when the step would not narrow anything down and should be skipped. */
  skip: boolean;
  /** The first question's shortcuts, which go straight to a pick. */
  shelves?: WizardOption[];
  /** On the first question, whom to ask about which movie they just watched, in the order to ask. */
  howWasIt?: HowWasIt[];
  /** On the first question, whether to offer "Which have you seen?" to someone Curatorr knows little of. */
  whichSeen?: boolean;
  /** On the first question around New Year, the year whose review to offer. */
  yearReview?: number;
}

/** "How was Heat?", for one of those picking. */
export interface HowWasIt {
  profileId: number;
  movie: ListedMovie;
  /** How many evenings ago they watched it: 0 today, 1 last night. */
  daysAgo: number;
}

export interface Reason {
  kind:
    | 'genre'
    | 'theme'
    | 'mood'
    | 'keyword'
    | 'time'
    | 'rating'
    | 'watchlist'
    | 'requested'
    | 'saga'
    | 'added'
    | 'taste'
    | 'season'
    | 'again';
  label: string;
}

export interface Pick {
  movie: MovieDTO;
  score: number;
  closeMatch: boolean;
  reasons: Reason[];
  /** Who among those picking has the movie on their watchlist (profile ids, in the group's order). */
  onWatchlistOf: number[];
}

export interface RecommendationsResponse {
  total: number;
  picks: Pick[];
  /** "Something like…": the movie the picks resemble. */
  like?: { id: number; title: string };
}

/** A movie to start "Something like…" from. */
export interface LikeSeed {
  id: number;
  title: string;
  year: number | null;
  posterUrl: string | null;
  watched: boolean;
}

/** Movie shape sent to the browser. */
export interface MovieDTO {
  id: number;
  title: string;
  year: number | null;
  overview: string;
  runtime: number | null;
  certification: string | null;
  genres: string[];
  ratings: Ratings;
  posterUrl: string | null;
  fanartUrl: string | null;
  trailerId: string | null;
  /** Opens the movie on the media server, in a browser. */
  watchUrl: string | null;
  /** Opens the movie in the media server's phone apps, where they take links (Plex). */
  watchAppUrl: string | null;
  saga: Omit<Saga, 'id'> | null;
  imdbId: string | null;
  tmdbId: number | null;
}

/** A movie on one of the profile's lists in Settings, or in "How was it?", with all they show of it. */
export interface ListedMovie {
  id: number;
  title: string;
  year: number | null;
  posterUrl: string | null;
}

/** A movie on "Which have you seen?". */
export interface WhichSeenMovie extends ListedMovie {
  /** Their latest "Seen it" mark, which unticking it takes back. */
  mark: number | null;
  /** They've watched it, so there's nothing to tick. */
  watched: boolean;
}

/** What the diary keeps of a movie, which may leave the library after it was watched. */
export interface DiaryMovie {
  title: string;
  year: number | null;
  runtime: number | null;
  certification: string | null;
  genres: string[];
  /** The ids of its moods. */
  moods: string[];
  posterUrl: string | null;
}

/** A movie in someone's year in review, which may have left the library. */
export interface YearMovie {
  tmdbId: number;
  title: string;
  year: number | null;
  posterUrl: string | null;
}

/** What someone watched in a year. Every number counts movies, each once however often it was watched. */
export interface YearReview {
  year: number;
  /** The year isn't over yet. */
  soFar: boolean;
  movies: number;
  /** How long they took, every time they were watched. */
  minutes: number;
  /** The one watched most often, if any was watched more than once. */
  most: { movie: YearMovie; times: number } | null;
  /** Up to three, the most watched first. */
  moods: { id: string; movies: number; posters: string[] }[];
  /** Who watched the same movies the same evenings, the most first, with posters of the last ones. */
  together: { profile: { id: number; name: string; avatarUrl: string | null }; movies: number; posters: string[] }[];
  /** Those they said they loved. */
  loved: YearMovie[];
  /** The months they watched something in, 0 for January, with the movies in the order they were watched. */
  months: { month: number; movies: YearMovie[] }[];
  /** When the diary began, if the year had begun by then: what came before it may be missing. */
  diarySince: number | null;
}

export interface YearReviewResponse {
  /** The years there's a review of, the latest first. */
  years: { year: number; movies: number }[];
  /** The one asked for, or the latest; null if there's none. */
  review: YearReview | null;
}

export interface AppStatus {
  version: string;
  /** A newer release on GitHub. Only admins are told, since they're the ones who can update. */
  update: { version: string; url: string } | null;
  setupComplete: boolean;
  demo: boolean;
  /** The media server Curatorr uses, or is being set up with. */
  server: MediaServer | null;
  isAdmin: boolean;
  profile: Profile | null;
  /** Who is watching with `profile` tonight; empty when it's on its own. */
  together: Profile[];
  library: { movies: number; lastSync: number | null; syncing: boolean; lastError: string | null };
  /**
   * The media server reads of who's watching: whether one is under way, and when one last changed what they pick from
   * (watched, their watchlist, what they can open). Null when none has since Curatorr started.
   */
  history: { changedAt: number | null; reading: boolean };
  /**
   * When tonight's picks end: the next 4 am turnover, by the server's clock and time zone, when picks reshuffle and
   * groups end. The app goes by this rather than the phone's own 4 am, which may be in another time zone.
   */
  turnover: number;
  /** Movies seen over ten months ago may come back (Settings → Picks). */
  watchAgain: boolean;
  /** Picks say when the movie would be over (Settings → Picks). */
  showEndTime: boolean;
}

// ---- What the API answers, besides the above. The server's handlers declare these, so a change on either side
// fails the typecheck instead of the app.

/**
 * What a mark did on the media server: changed it, it already matched, nothing to do (no media server, syncing off),
 * or the server couldn't be reached.
 */
export type ServerSyncResult = 'synced' | 'already' | 'skipped' | 'failed';

/** POST /api/feedback: the rows saved, one per person (`id` is the first), and what the media server did. */
export interface FeedbackResponse {
  id: number;
  ids: number[];
  server?: ServerSyncResult;
}

/** DELETE /api/feedback/:id. `server` only for a mark, when the media server had to be changed back. */
export interface UndoResponse {
  ok: true;
  server?: ServerSyncResult;
}

/** DELETE /api/watchlist/:movieId: what the media server did, and who among those watching still has it there. */
export interface WatchlistRemoval {
  server: ServerSyncResult;
  onWatchlistOf: number[];
}

/**
 * A movie on the profile's Watchlist, Seen it or Never. `id` is its mark's, for Restore. A movie that's only on the
 * media server's watchlist has no mark, so no `id`; its `createdAt` is when Curatorr first saw it there, if it knows.
 */
export type MarkedMovie =
  /** `longAgo`: all that says they've seen it is a tick in "Which have you seen?". */
  | { id: number; kind: MarkKind; createdAt: number; longAgo?: boolean; movie: ListedMovie }
  | { id: null; kind: 'later'; createdAt: number | null; movie: ListedMovie };

/** What the profile said when asked "How was it?" about a movie, and when it first did. */
export interface AnsweredMovie {
  id: number;
  kind: VerdictKind;
  createdAt: number;
  movie: ListedMovie;
}

/** GET /api/hidden: a movie on one of the profile's lists. */
export type HiddenMovie = MarkedMovie | AnsweredMovie;

/** Someone picked to decide along ("Decide from every phone"): whether they joined, and how many movies they swiped. */
export interface DecidingPerson {
  id: number;
  name: string;
  avatarUrl: string | null;
  joined: boolean;
  swiped: number;
}

/** A movie someone deciding liked, and who did. */
export interface ClosestMovie {
  movieId: number;
  likedBy: number[];
}

/**
 * What phones deciding together are at, as one of them sees it: people are still joining (`gathering`), everyone swipes,
 * nothing matched (`closest`), or a movie is `decided`.
 */
export interface Deciding {
  id: string;
  phase: 'gathering' | 'swiping' | 'closest' | 'decided';
  /** Whose phone dealt the movies: only they can call it off. */
  startedBy: number;
  people: DecidingPerson[];
  /** The movies to swipe now, in the order everyone gets them. "12 more" starts the next `round`. */
  round: number;
  movieIds: number[];
  /** This person's own swipes among them. How the others swiped only shows once nothing matched. */
  mine: { movieId: number; like: boolean }[];
  /** Once nothing matched: what someone liked, and how many movies are left to deal. */
  closest: ClosestMovie[];
  more: number;
  /** The movie it's going to be, and who settled on it: nobody when everyone liked it. */
  decided: { movieId: number; by: number | null } | null;
  /** When someone tapped Watch. */
  watchingSince: number | null;
}

/**
 * POST /api/deciding/:id, what someone deciding along did. `finish` stops waiting for the others, `choose` settles on one
 * of the closest for everyone, and `reopen` goes back to them.
 */
export type DecidingAction =
  | { do: 'join' | 'start' | 'finish' | 'more' | 'reopen' | 'watch' | 'unwatch' | 'cancel' }
  | { do: 'swipe'; movieId: number; like: boolean }
  | { do: 'unswipe' | 'choose'; movieId: number };

/** GET and POST /api/deciding, and what each action answers: what the device's profile is deciding along on, if anything. */
export interface DecidingResponse {
  deciding: Deciding | null;
}

/** GET /api/profiles. `locked`: the profile has a PIN this device hasn't entered yet. */
export interface ProfileChoice extends Profile {
  locked: boolean;
}

/** Profiles as Settings and the user import list them. `serverUser`: it stands for a user on the media server. */
export interface ImportedProfile extends Profile {
  hidden: boolean;
}
export interface SettingsProfile extends ImportedProfile {
  serverUser: boolean;
}

/** GET /api/settings: everything Settings shows an administrator, and never a token or API key. */
export interface SettingsResponse {
  /** The media server Curatorr uses, or is being set up with. */
  server: MediaServer | null;
  radarr: { url: string; hasApiKey: boolean } | null;
  /** The last read of Seerr: requested movies in the library, for how many profiles. */
  seerr: {
    url: string;
    hasApiKey: boolean;
    at: number | null;
    requests: number;
    profiles: number;
    error: string | null;
  } | null;
  plex: {
    signedIn: boolean;
    ownerName: string | null;
    serverName: string | null;
    serverUrl: string | null;
    machineId: string | null;
    sectionIds: string[];
  };
  jellyfin: {
    url: string;
    /** Where Watch on Jellyfin goes, when that's another address. */
    publicUrl: string | null;
    serverName: string;
    ownerName: string;
    libraryIds: string[];
  } | null;
  app: {
    includeWatched: boolean;
    syncIntervalHours: number;
    syncToServer: boolean;
    boostRequests: boolean;
    watchAgain: boolean;
    showEndTime: boolean;
  };
  sync: { at: number | null; movies: number; matched: number; error: string | null; syncing: boolean };
  /** Radarr's webhook: the secret in its address, and when Radarr last called, with what. */
  webhook: { token: string; at: number | null; event: string | null; title: string | null };
  profiles: SettingsProfile[];
}

/** A Plex or Jellyfin library that can hold movies. */
export interface ServerLibrary {
  key: string;
  title: string;
}

/** Setting up Plex or Jellyfin: the libraries found on the server just chosen. */
export interface ServerLibraries {
  ok: true;
  libraries: ServerLibrary[];
}

/** POST /api/setup/plex/server: its libraries, and which server it is, which an address typed by hand doesn't say. */
export interface PlexServerChosen extends ServerLibraries {
  machineId: string;
}

/** GET /api/setup/plex/servers: a Plex server the owner can use, and how each of its addresses answered. */
export interface PlexServerOption {
  name: string;
  machineId: string;
  connections: { url: string; local: boolean; relay: boolean; ok: boolean; ms: number | null }[];
}

/** POST /api/plex/pin: a Plex sign-in started on this device. */
export interface PlexPinStarted {
  id: number;
  code: string;
  authUrl: string;
}

/** POST /api/plex/pin/:id/claim: still waiting for plex.tv, or signed in, and as whom. */
export interface PlexPinClaim {
  status: 'pending' | 'ok';
  account?: { name: string; thumb: string | null };
}

/** What an error answer can carry besides its message, which the app acts on. */
export interface ErrorFlags {
  /** The profile (`profileId`, when watching together) asks for its PIN. */
  needPin?: boolean;
  profileId?: number;
  /** Pick a profile first: the device has none, or it's gone. */
  needProfile?: boolean;
  needSetup?: boolean;
  /** Only an administrator signed in on this device may do this. */
  needAdmin?: boolean;
}

/** How often Settings offers to sync with Radarr, in hours. The server takes no other value. */
export const SYNC_INTERVAL_HOURS = [1, 3, 6, 12, 24] as const;
