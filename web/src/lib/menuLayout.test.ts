import { describe, expect, it } from 'vitest';
import { MENU_WIDTH, placeMenu } from './menuLayout';

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const poster = (left: number, top: number, width = 130, height = 195) => ({ left, top, width, height });
/** Four rows under a title. */
const HEIGHT = 232;

describe('placeMenu', () => {
  const upright = { width: 390, height: 844 };
  const sideways = { width: 844, height: 390 };

  it('opens under the poster when there is room, on its side of the screen', () => {
    expect(placeMenu(poster(20, 300), HEIGHT, upright, NONE)).toMatchObject({ poster: 300, top: 507, left: 20, origin: 'left top' });
    expect(placeMenu(poster(240, 300), HEIGHT, upright, NONE)).toMatchObject({ left: 370 - MENU_WIDTH, origin: 'right top' });
  });

  it('stays clear of the edges for a poster in the middle', () => {
    // Just past the screen's middle, the menu lines up with its right side, which alone would put it at 5.
    expect(placeMenu(poster(142, 300, 111, 167), HEIGHT, upright, NONE).left).toBe(16);
    // Just before it, with its left side, which would end 3 from the other edge.
    expect(placeMenu(poster(139, 300, 111, 167), HEIGHT, upright, NONE).left).toBe(390 - 16 - MENU_WIDTH);
  });

  it('opens over a poster near the bottom, and keeps the poster on the screen', () => {
    // Half behind the bottom bar: it moves up into view first.
    expect(placeMenu(poster(20, 700), HEIGHT, upright, NONE)).toMatchObject({ poster: 633, top: 389, origin: 'left bottom' });
  });

  it('moves the poster up until both fit', () => {
    const small = { width: 320, height: 500 };
    expect(placeMenu(poster(20, 200), HEIGHT, small, NONE)).toMatchObject({ poster: 45, top: 252, origin: 'left top' });
  });

  it('goes beside the poster on a phone held sideways, all of it on screen', () => {
    const right = placeMenu(poster(60, 250), HEIGHT, sideways, NONE);
    expect(right).toMatchObject({ poster: 179, left: 60 + 130 + 12, origin: 'left bottom' });
    expect(right.top + HEIGHT).toBeLessThanOrEqual(390 - 16);
    // No room to its right, and the notch takes the other end.
    const left = placeMenu(poster(640, 250), HEIGHT, sideways, { ...NONE, left: 59, right: 59 });
    expect(left).toMatchObject({ left: 640 - 12 - MENU_WIDTH, origin: 'right bottom' });
  });

  it('never gets taller than the screen: the rest scrolls', () => {
    const { top, maxHeight } = placeMenu(poster(60, 60), HEIGHT, { width: 568, height: 240 }, NONE);
    expect(top).toBe(16);
    expect(maxHeight).toBe(240 - 32);
  });
});
