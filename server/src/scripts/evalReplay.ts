// How `npm run eval` goes back to an evening: the library and the marks as they stood then. Pure, so it's tested
// (evalReplay.test.ts): whatever slips in from after the choice makes the ranking look better than it was.
import { arrivalTime, dayStart, type FeedbackEvent, type FeedbackKind, type Movie } from '@curatorr/shared';

/**
 * The movies that had arrived by `at`, and the one `watched` then. Its file can be newer than the watch (replaced since,
 * or watched before Radarr had it): when it first came isn't known, so it doesn't count as a new arrival.
 */
export function libraryBefore<M extends Movie>(movies: M[], at: number, watched?: number): M[] {
  return movies.flatMap((m) => {
    if ((arrivalTime(m) ?? 0) <= at) return [m];
    return m.id === watched ? [{ ...m, arrivedAt: null, addedAt: null }] : [];
  });
}

const PASSES: readonly FeedbackKind[] = ['shown', 'skipped'];

/**
 * What the profile had marked by `at`. When it `replays` the question that evening's watch answered, the evening's own
 * passes stay out: they were made on the way to the movie watched, so they'd clear its path.
 */
export function feedbackBefore(events: FeedbackEvent[], at: number, replays = false): FeedbackEvent[] {
  const evening = dayStart(at);
  return events.filter((e) => e.createdAt < at && !(replays && e.createdAt >= evening && PASSES.includes(e.kind)));
}
