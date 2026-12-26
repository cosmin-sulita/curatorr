// "What's wrong with these?": after passing on a few picks, saying they're too long, too heavy or too old brings others.
import { fitsLimits } from './criteria.ts';
import { MIN_OPTION_COUNT, SAGA_TIME, TIME_OPTIONS } from './taxonomy.ts';
import type { Criteria, Movie, PickLimits, WrongReason } from './types.ts';

/** It's only offered after passing on this many picks. */
export const WRONG_AFTER = 3;

/** How long "too long" may leave movies: the time question's shorter answers, the longest first. */
export const LENGTH_LIMITS = TIME_OPTIONS.filter((t) => t.maxRuntime != null).sort(
  (a, b) => b.maxRuntime! - a.maxRuntime!,
);

/**
 * What can be wrong with the picks someone passed on, and what saying so would set, the mildest limit that helps: one
 * that leaves out at least half of them, or else any. `left` is how many picks they haven't passed on would then show:
 * a reason that leaves too few isn't offered.
 */
export function wrongReasons(passed: Movie[], c: Criteria, left: (limits: PickLimits) => number): WrongReason[] {
  const limitFor = (steps: PickLimits[]): PickLimits | null => {
    const helping = steps
      .map((limits) => ({ limits, out: passed.filter((m) => !fitsLimits(m, limits)).length }))
      .filter(({ out }) => out > 0);
    // They come mildest first. When the one for half of them leaves too few, a stricter one would too.
    const half = helping.find(({ out }) => out * 2 >= passed.length);
    const tried = new Set([half, helping[0]].flatMap((step) => (step ? [step.limits] : [])));
    return [...tried].find((limits) => left(limits) >= MIN_OPTION_COUNT) ?? null;
  };
  // Each decade after one of theirs. Those they already set are behind them: every pick was within them.
  const decades = new Set(passed.flatMap((m) => (m.year ? [Math.floor(m.year / 10) * 10 + 10] : [])));
  const reasons: [WrongReason['id'], PickLimits[]][] = [
    // Starting a saga is for more than one evening anyway.
    ['long', c.time === SAGA_TIME ? [] : LENGTH_LIMITS.map((t) => ({ under: t.id }))],
    // Asking for something dark, they knew.
    ['heavy', c.mood === 'dark' ? [] : [{ heavy: 'no' }]],
    ['old', [...decades].sort((a, b) => a - b).map((from) => ({ from }))],
  ];
  return reasons.flatMap(([id, steps]) => {
    const limits = limitFor(steps);
    return limits ? [{ id, limits }] : [];
  });
}
