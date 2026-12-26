import type { Deciding, DecidingPerson } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import { barText, barTopic, decidedHeading, invitation, isOpen, likedBy, mySwipes, nextMovie, progress, waitingFor } from './deciding';

const person = (id: number, name: string, swiped = 0, joined = true): DecidingPerson => ({
  id,
  name,
  avatarUrl: null,
  joined,
  swiped,
});
const alex = person(1, 'Alex');
const sam = person(2, 'Sam');
const kids = person(3, 'Kids', 0, false);

const deciding = (over: Partial<Deciding> = {}): Deciding => ({
  id: 'a',
  phase: 'swiping',
  startedBy: 1,
  people: [alex, sam],
  round: 1,
  movieIds: [10, 11, 12],
  mine: [],
  closest: [],
  more: 0,
  decided: null,
  watchingSince: null,
  ...over,
});

describe('the movie to swipe', () => {
  it('is the first one without an answer, counting those on their way', () => {
    const d = deciding({ mine: [{ movieId: 10, like: true }] });
    expect(nextMovie(d, new Map())).toBe(11);
    expect(nextMovie(d, new Map([[11, false]]))).toBe(12);
    expect(nextMovie(d, new Map([[11, false], [12, true]]))).toBeUndefined();
  });

  it('is the one taken back, also before the server knows', () => {
    const d = deciding({ mine: [{ movieId: 10, like: true }, { movieId: 11, like: false }] });
    expect(nextMovie(d, new Map([[11, null]]))).toBe(11);
  });

  it('has the last swipe last, which is the one Undo takes back', () => {
    const d = deciding({ mine: [{ movieId: 10, like: true }, { movieId: 11, like: false }] });
    expect(mySwipes(d, new Map([[12, true]])).at(-1)).toEqual({ movieId: 12, like: true });
    expect(mySwipes(d, new Map([[11, null]]))).toEqual([{ movieId: 10, like: true }]);
    // Arrived, but not cleared yet: it counts once.
    expect(mySwipes(d, new Map([[11, false]]))).toHaveLength(2);
  });

  it('leaves out swipes of the round before', () => {
    expect(mySwipes(deciding(), new Map([[7, true]]))).toEqual([]);
  });
});

describe('what it says', () => {
  it('invites someone, naming the others', () => {
    expect(invitation(deciding(), 2)).toBe('Alex is picking a movie with you');
    expect(invitation(deciding({ people: [alex, sam, kids] }), 2)).toBe('Alex is picking a movie with you and Kids');
    // Whoever started it was removed or hidden since.
    expect(invitation(deciding({ people: [sam, kids] }), 2)).toBe('Someone is picking a movie with you and Kids');
  });

  it('says on the bar what waits there', () => {
    const people = [alex, sam, kids];
    expect(barText(deciding({ people }), 3)).toBe('Alex is picking a movie with you and Sam');
    expect(barText(deciding({ people }), 1)).toBe("You're deciding with Sam");
    expect(barText(deciding({ people, phase: 'gathering' }), 1)).toBe("You're deciding with Sam and Kids");
    expect(barText(deciding({ phase: 'closest' }), 1)).toBe("There's no movie you all like yet");
    expect(barText(deciding({ phase: 'decided' }), 1)).toBe("It's decided what you're watching");
  });

  it('closes the bar for good before joining, and after it until something changes', () => {
    const topics = (joined: boolean) => (['gathering', 'swiping'] as const).map((phase) => barTopic(deciding({ phase }), joined));
    expect(new Set(topics(false)).size).toBe(1);
    expect(new Set(topics(true)).size).toBe(2);
  });

  it('says how far everyone is, and whom it waits for', () => {
    const d = deciding({ people: [person(1, 'Alex', 3), person(2, 'Sam', 1), kids] });
    expect(d.people.map((p) => progress(p, d))).toEqual(['Done', '1 of 3', 'Not in yet']);
    expect(progress(alex, deciding({ phase: 'gathering' }))).toBe('In');
    expect(waitingFor(d, 1)).toEqual(['Sam']);
  });

  it('names who liked one of the closest, you first', () => {
    const d = deciding({ people: [alex, sam, kids] });
    expect(likedBy(d, [1, 2], 2)).toBe('You and Alex liked it');
    expect(likedBy(d, [1, 3], 2)).toBe('Alex and Kids liked it');
  });

  it('says whose choice it was, unless you all like it', () => {
    const by = (id: number | null) => deciding({ phase: 'decided', decided: { movieId: 10, by: id } });
    expect(decidedHeading(by(null), 1)).toBe('You all like this one');
    expect(decidedHeading(by(1), 1)).toBe('You picked this one');
    expect(decidedHeading(by(2), 1)).toBe('Sam picked this one');
  });

  it('can only be joined while there is something to swipe', () => {
    const phases = ['gathering', 'swiping', 'closest', 'decided'] as const;
    expect(phases.filter((phase) => isOpen(deciding({ phase })))).toEqual(['gathering', 'swiping']);
  });
});
