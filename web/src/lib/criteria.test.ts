import { describe, expect, it } from 'vitest';
import { SURPRISE_URL, answersBefore, criteriaFrom, isStep, limitLabels, limitedUrl, nextUrl, wrongCopy } from './criteria';
import { withQuery } from './url';

describe('answers in the address', () => {
  it('reads every answer, and none as null', () => {
    expect(criteriaFrom(new URLSearchParams('genre=Comedy&mood=light'))).toEqual({
      genre: 'Comedy',
      theme: null,
      mood: 'light',
      time: null,
      shelf: null,
      under: null,
      heavy: null,
      from: null,
    });
  });

  it('moves on to the next question with the answers so far, and to a pick after the last', () => {
    expect(nextUrl('genre', {}, 'Comedy')).toBe('/ask/theme?genre=Comedy');
    expect(nextUrl('theme', { genre: 'Comedy' }, 'heist')).toBe('/ask/mood?genre=Comedy&theme=heist');
    expect(nextUrl('time', { genre: 'Comedy', theme: 'heist', mood: 'any' }, 'quick')).toBe(
      '/pick?genre=Comedy&theme=heist&mood=any&time=quick',
    );
  });

  it('drops the answers to later questions when one is asked again (going back)', () => {
    const later = { genre: 'Comedy', theme: 'heist', mood: 'light', time: 'quick' };
    expect(answersBefore('theme', later)).toEqual({ genre: 'Comedy' });
    expect(nextUrl('theme', later, 'space')).toBe('/ask/mood?genre=Comedy&theme=space');
  });

  it('round-trips: what an address says is what the next one carries on from', () => {
    const url = nextUrl('mood', criteriaFrom(new URLSearchParams('genre=Horror&theme=zombies')), 'dark');
    expect(criteriaFrom(new URL(url, 'http://x').searchParams)).toMatchObject({ genre: 'Horror', theme: 'zombies', mood: 'dark' });
  });

  it('knows the questions, and "Surprise me" answers none of them', () => {
    expect(isStep('mood')).toBe(true);
    expect(isStep('pick')).toBe(false);
    expect(isStep(undefined)).toBe(false);
    expect(SURPRISE_URL).toBe('/pick?genre=any&theme=any&mood=any&time=any');
  });

  it('leaves empty values out of an address', () => {
    expect(withQuery('/like', { q: '', id: null, page: '2' })).toBe('/like?page=2');
    expect(withQuery('/pick', {})).toBe('/pick');
  });
});

describe("what was wrong with the picks, in the address", () => {
  it('adds up, on top of the answers, a shortcut or a movie', () => {
    const first = limitedUrl(new URLSearchParams('genre=Drama&theme=any'), { under: 'standard' });
    expect(first).toBe('/pick?genre=Drama&theme=any&under=standard');
    const next = (limits: object) => limitedUrl(new URL(first, 'http://x').searchParams, limits);
    expect(next({ from: 2000 })).toBe('/pick?genre=Drama&theme=any&under=standard&from=2000');
    // A stricter length takes the place of the one before.
    expect(next({ under: 'quick' })).toBe('/pick?genre=Drama&theme=any&under=quick');
    expect(limitedUrl(new URLSearchParams('like=12'), { heavy: 'no' })).toBe('/pick?like=12&heavy=no');
  });

  it('is read back, and forgotten by the questions', () => {
    const criteria = criteriaFrom(new URLSearchParams('genre=Drama&under=quick&heavy=no&from=2010'));
    expect(criteria).toMatchObject({ under: 'quick', heavy: 'no', from: 2010 });
    expect(answersBefore('time', criteria)).toEqual({ genre: 'Drama', theme: null, mood: null });
    expect(criteriaFrom(new URLSearchParams('heavy=yes&from=long+ago'))).toMatchObject({ heavy: null, from: null });
  });

  it('is said over the pick, and under each reason', () => {
    expect(limitLabels({ under: 'standard', heavy: 'no', from: 2000 })).toEqual(['up to 2h15', 'nothing heavy', 'from 2000 on']);
    expect(limitLabels({ under: null, heavy: null, from: null })).toEqual([]);
    expect(limitLabels({ under: 'nope' })).toEqual([]);
    expect(wrongCopy({ id: 'long', limits: { under: 'quick' } })).toEqual({ label: 'Too long', effect: 'Under 1h45' });
    expect(wrongCopy({ id: 'heavy', limits: { heavy: 'no' } })).toEqual({ label: 'Too heavy', effect: 'Nothing dark or sad' });
    expect(wrongCopy({ id: 'old', limits: { from: 2000 } })).toEqual({ label: 'Too old', effect: 'From 2000 on' });
  });
});
