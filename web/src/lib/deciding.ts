import type { Deciding, DecidingPerson } from '@curatorr/shared';
import { listNames, plural } from './format';

/** Where phones decide together. */
export const DECIDE = '/decide';

/** Swipes on their way to the server, by movie: whether they'd watch it, or null for one being taken back. */
export type Sent = ReadonlyMap<number, boolean | null>;

/** Someone's own swipes on these movies, the last one last, as if those on their way had arrived. */
export function mySwipes(d: Deciding, sent: Sent): Deciding['mine'] {
  const going = [...sent].flatMap(([movieId, like]) =>
    like !== null && d.movieIds.includes(movieId) ? [{ movieId, like }] : [],
  );
  return [...d.mine.filter((s) => !sent.has(s.movieId)), ...going];
}

/** The movie to swipe next: also one whose swipe couldn't be saved, or was taken back. */
export function nextMovie(d: Deciding, sent: Sent): number | undefined {
  const done = new Set(mySwipes(d, sent).map((s) => s.movieId));
  return d.movieIds.find((id) => !done.has(id));
}

/** Whether there's still something to join: once nothing matched, or it's decided, whoever isn't in comes too late. */
export const isOpen = (d: Deciding) => d.phase === 'gathering' || d.phase === 'swiping';

const names = (people: DecidingPerson[]) => people.map((p) => p.name);

/** "Alex is picking a movie with you and Kids", to `profileId`. */
export function invitation(d: Deciding, profileId: number) {
  const starter = d.people.find((p) => p.id === d.startedBy);
  const others = d.people.filter((p) => p.id !== profileId && p !== starter);
  return `${starter?.name ?? 'Someone'} is picking a movie with ${listNames(['you', ...names(others)])}`;
}

/** What the bar on other screens says to someone who's in, or who said Not now. */
export function barText(d: Deciding, profileId: number) {
  const me = d.people.find((p) => p.id === profileId);
  if (!me?.joined) return invitation(d, profileId);
  if (d.phase === 'decided') return "It's decided what you're watching";
  if (d.phase === 'closest') return "There's no movie you all like yet";
  return `You're deciding with ${listNames(names(d.people.filter((p) => p !== me && (p.joined || d.phase === 'gathering'))))}`;
}

/** What the bar is about. Closed, it stays away until it has something else to say. */
export const barTopic = (d: Deciding, joined: boolean) => (joined ? `${d.id} ${d.phase}` : d.id);

/** What it says under someone's picture: whether they're in, and then how far they are. */
export function progress(p: DecidingPerson, d: Deciding) {
  if (!p.joined) return 'Not in yet';
  if (d.phase === 'gathering') return 'In';
  return p.swiped >= d.movieIds.length ? 'Done' : `${p.swiped} of ${d.movieIds.length}`;
}

/** Whom someone who's through is waiting for. */
export const waitingFor = (d: Deciding, profileId: number) =>
  names(d.people.filter((p) => p.id !== profileId && p.joined && p.swiped < d.movieIds.length));

/** "You and Sam liked it", under one of the closest. */
export function likedBy(d: Deciding, ids: number[], profileId: number) {
  const others = names(d.people.filter((p) => p.id !== profileId && ids.includes(p.id)));
  return `${listNames([...(ids.includes(profileId) ? ['You'] : []), ...others])} liked it`;
}

/** Over the movie it's going to be. */
export function decidedHeading(d: Deciding, profileId: number) {
  const by = d.decided?.by;
  if (by == null) return 'You all like this one';
  if (by === profileId) return 'You picked this one';
  return `${d.people.find((p) => p.id === by)?.name ?? 'Someone'} picked this one`;
}

/** The rules, in one breath. */
export const rules = (d: Deciding) =>
  `Swipe the same ${plural(d.movieIds.length, 'movie')}, each on your own phone. The first one you all like wins.`;
