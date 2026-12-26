import { arrivalTime, type FeedbackEvent, type FeedbackKind } from '@curatorr/shared';
import { describe, expect, it } from 'vitest';
import { storedMovieMaker } from '../testing.ts';
import { feedbackBefore, libraryBefore } from './evalReplay.ts';

const HOUR = 60 * 60 * 1000;
/** 9 pm, local time, on the evening replayed. */
const EVENING = new Date(2026, 5, 10, 21).getTime();
const iso = (hours: number) => new Date(EVENING + hours * HOUR).toISOString();

describe('the library on a replayed evening', () => {
  const movie = storedMovieMaker();
  const old = movie({ title: 'Old', arrivedAt: iso(-900) });
  const later = movie({ title: 'Later', arrivedAt: iso(48) });
  const upgraded = movie({ title: 'Upgraded', addedAt: iso(-900), arrivedAt: iso(48) });

  it("holds what had arrived by then, and the movie watched whatever its file's date", () => {
    expect(libraryBefore([old, later, upgraded], EVENING).map((m) => m.title)).toEqual(['Old']);
    expect(libraryBefore([old, later, upgraded], EVENING, upgraded.id).map((m) => m.title)).toEqual(['Old', 'Upgraded']);
  });

  it("doesn't count a watched movie as new for a file that came after the watch", () => {
    const kept = libraryBefore([old, upgraded], EVENING, upgraded.id).find((m) => m.id === upgraded.id)!;
    expect(arrivalTime(kept)).toBeNull();
    // Its own arrival counts when it came before.
    expect(libraryBefore([old], EVENING, old.id)[0]).toBe(old);
  });
});

describe('the marks on a replayed evening', () => {
  const event = (kind: FeedbackKind, hours: number): FeedbackEvent => ({ movieId: 1, kind, createdAt: EVENING + hours * HOUR });
  const kinds = (events: FeedbackEvent[]) => events.map((e) => `${e.kind} ${(e.createdAt - EVENING) / HOUR}`);

  it('leaves out what came later', () => {
    expect(kinds(feedbackBefore([event('never', -30), event('never', 1)], EVENING))).toEqual(['never -30']);
  });

  it("leaves out the evening's own passes when it replays the evening's question", () => {
    const events = [event('skipped', -24), event('shown', -24), event('skipped', -1), event('shown', -1), event('later', -1)];
    expect(kinds(feedbackBefore(events, EVENING, true))).toEqual(['skipped -24', 'shown -24', 'later -1']);
    // Tonight's ranking counts them, as the server does.
    expect(feedbackBefore(events, EVENING)).toHaveLength(5);
  });
});
