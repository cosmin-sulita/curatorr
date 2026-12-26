import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY, dayEnd, dayStart, daysBefore, eveningsBefore, pickingDay } from './clock.ts';

afterEach(() => vi.unstubAllEnvs());
const at = (iso: string) => Date.parse(iso);

describe('the evening clock', () => {
  it('turns over at 4 am, and starts then', () => {
    vi.stubEnv('TZ', 'America/New_York');
    expect(pickingDay(at('2026-06-10T03:59:00-04:00'))).toBe('2026-06-09');
    expect(pickingDay(at('2026-06-10T04:00:00-04:00'))).toBe('2026-06-10');
    expect(dayStart(at('2026-06-10T03:59:00-04:00'))).toBe(at('2026-06-09T04:00:00-04:00'));
    expect(dayStart(at('2026-06-10T21:00:00-04:00'))).toBe(at('2026-06-10T04:00:00-04:00'));
    expect(pickingDay(at('2026-01-01T02:00:00-05:00'))).toBe('2025-12-31');
  });

  it('turns over at 4 am on the nights the clocks change too', () => {
    vi.stubEnv('TZ', 'America/New_York');
    // Forward at 2 am: 4 am comes three hours after midnight. Back at 2 am: five.
    for (const [day, before, off] of [['2026-03-08', '2026-03-07', '-04:00'], ['2026-11-01', '2026-10-31', '-05:00']]) {
      const four = at(`${day}T04:00:00${off}`);
      expect([pickingDay(four - 60_000), pickingDay(four)], day).toEqual([before, day]);
      expect(dayStart(four), day).toBe(four);
      expect(dayStart(four - 60_000), day).toBeLessThan(four - DAY / 2);
      expect([dayEnd(four - DAY / 2), dayEnd(four - 60_000)], day).toEqual([four, four]);
      expect(dayStart(dayEnd(four)), day).toBe(dayEnd(four));
      expect(dayStart(dayEnd(four) - 1), day).toBe(four);
    }
  });

  it('counts evenings apart, with a movie that ended after midnight on the one before', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const evening = at('2026-06-10T20:00:00-04:00');
    expect(eveningsBefore(at('2026-06-10T18:00:00-04:00'), evening)).toBe(0);
    expect(eveningsBefore(at('2026-06-10T01:00:00-04:00'), evening)).toBe(1);
    expect(eveningsBefore(at('2026-06-09T22:00:00-04:00'), evening)).toBe(1);
    // Still the same evening after midnight, and a server's clock may run ahead.
    expect(eveningsBefore(at('2026-06-10T23:00:00-04:00'), at('2026-06-11T00:30:00-04:00'))).toBe(0);
    expect(eveningsBefore(at('2026-06-11T09:00:00-04:00'), evening)).toBe(0);
    // Across the nights the clocks change.
    expect(eveningsBefore(at('2026-03-07T21:00:00-05:00'), at('2026-03-08T20:00:00-04:00'))).toBe(1);
    expect(eveningsBefore(at('2026-10-31T21:00:00-04:00'), at('2026-11-01T20:00:00-05:00'))).toBe(1);
  });

  it('counts the days before an evening by the calendar, not in lots of 24 hours', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const evening = at('2026-06-10T20:00:00-04:00');
    expect(daysBefore(at('2026-06-10T09:00:00-04:00'), evening)).toBe(0);
    expect(daysBefore(at('2026-06-10T02:00:00-04:00'), evening)).toBe(0);
    expect(daysBefore(at('2026-06-09T23:00:00-04:00'), evening)).toBe(1);
    expect(daysBefore(at('2026-06-08T23:00:00-04:00'), evening)).toBe(2);
    // After midnight it's still the same evening.
    const late = at('2026-06-11T01:00:00-04:00');
    expect(daysBefore(at('2026-06-10T15:00:00-04:00'), late)).toBe(0);
    expect(daysBefore(at('2026-06-11T00:30:00-04:00'), late)).toBe(0);
    // Across the night the clocks change, a day is 23 or 25 hours.
    expect(daysBefore(at('2026-03-07T23:00:00-05:00'), at('2026-03-08T20:00:00-04:00'))).toBe(1);
    expect(daysBefore(at('2026-10-31T23:00:00-04:00'), at('2026-11-01T20:00:00-05:00'))).toBe(1);
  });
});
