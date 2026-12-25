/** Where the poster menu goes (PosterMenu). Numbers in, numbers out, so it's tested without a screen. */

export const MENU_WIDTH = 248;
const GAP = 12;
const EDGE = 16;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The parts of the screen a notch, the status bar and the home indicator take. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MenuPlace {
  /** The poster's new top: it moves fully into view, since it may sit behind the bottom bar, or past an edge. */
  poster: number;
  top: number;
  left: number;
  /** What there's room for from `top` down. */
  maxHeight: number;
  /** The corner next to the poster, which the menu grows from. */
  origin: string;
}

/**
 * The menu opens under the poster, or over it, or the poster moves up until both fit, as an iPhone does. On a phone
 * held sideways, where they can't, it opens beside the poster.
 */
export function placeMenu(anchor: Box, height: number, screen: { width: number; height: number }, insets: Insets): MenuPlace {
  const min = insets.top + EDGE;
  const max = screen.height - insets.bottom - EDGE;
  const start = insets.left + EDGE;
  const end = screen.width - insets.right - EDGE;
  const right = anchor.left + anchor.width;
  const poster = Math.max(min, Math.min(Math.max(anchor.top, min), max - anchor.height));
  const place = (at: Omit<MenuPlace, 'maxHeight'>): MenuPlace => ({ ...at, maxHeight: max - at.top });

  const onLeft = anchor.left + anchor.width / 2 < screen.width / 2;
  const side = onLeft ? 'left' : 'right';
  const left = Math.max(start, Math.min(onLeft ? anchor.left : right - MENU_WIDTH, end - MENU_WIDTH));
  const under = (y: number) => place({ poster: y, top: y + anchor.height + GAP, left, origin: `${side} top` });

  if (poster + anchor.height + GAP + height <= max) return under(poster);
  if (poster - GAP - height >= min) return place({ poster, top: poster - GAP - height, left, origin: `${side} bottom` });
  if (min + anchor.height + GAP + height <= max) return under(max - height - GAP - anchor.height);

  // Its foot in line with the poster's, unless that leaves the screen.
  const top = Math.max(min, Math.min(poster + anchor.height, max) - height);
  if (right + GAP + MENU_WIDTH <= end) return place({ poster, top, left: right + GAP, origin: 'left bottom' });
  if (anchor.left - GAP - MENU_WIDTH >= start) {
    return place({ poster, top, left: anchor.left - GAP - MENU_WIDTH, origin: 'right bottom' });
  }
  return place({ poster, top, left, origin: `${side} bottom` });
}
