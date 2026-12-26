import { useEffect, useState, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { withQuery } from './url';

export { withQuery };

/**
 * A deliberately tiny history router. Every wizard answer lives in the URL,
 * so the phone's back gesture steps back through the questions.
 */

const NAV_EVENT = 'curatorr:navigate';

function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback);
  window.addEventListener(NAV_EVENT, callback);
  return () => {
    window.removeEventListener('popstate', callback);
    window.removeEventListener(NAV_EVENT, callback);
  };
}

const snapshot = () => window.location.pathname + window.location.search;

/** How the latest move happened: forward, back, or with an animation of the browser's own (Safari's swipe back). */
export type Direction = 'forward' | 'back' | 'none';

// Each entry's place in history, to tell Back from forward when the browser moves through it.
const placeOf = (state: unknown) => (state as { idx?: number } | null)?.idx ?? 0;
let place = placeOf(window.history.state);
let direction: Direction = 'forward';
// When the screen, or something on it, last changed: the second tap of a double tap mustn't act on what the first one
// opened.
let arrivedAt = 0;
let moves = 0;

function arrive() {
  arrivedAt = performance.now();
  moves++;
}

window.addEventListener('popstate', (e) => {
  arrive();
  const idx = placeOf(e.state);
  const animated = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
  direction = animated ? 'none' : idx < place ? 'back' : 'forward';
  place = idx;
});

/** True for a moment after moving to another screen (Back included), so the taps that matter can wait it out. */
export const justArrived = (ms = 300) => performance.now() - arrivedAt < ms;

/** Something came or went on the screen itself, so what's under the finger changed: taps wait as after a move. */
export function holdTaps() {
  arrivedAt = performance.now();
}

/** How many times the app has moved to another screen since it opened (see Title). */
export const arrivals = () => moves;

/** Pure, so it's safe to read while rendering. */
export const navigationDirection = () => direction;

/**
 * `back`: the move goes back to an earlier screen, like the logo going home, so it slides in as Back does.
 * `animate: false`: the screen just changes, as when the app starts over on coming back the next day.
 */
export function navigate(to: string, opts: { replace?: boolean; back?: boolean; animate?: boolean } = {}) {
  if (to === snapshot()) return;
  if (opts.replace) window.history.replaceState({ idx: place }, '', to);
  else {
    window.history.pushState({ idx: ++place }, '', to);
    arrive();
  }
  direction = opts.animate === false ? 'none' : opts.back ? 'back' : 'forward';
  window.dispatchEvent(new Event(NAV_EVENT));
  window.scrollTo({ top: 0 });
}

/** Back to the screen before, or to the first question when the app was opened on this one. */
export function leave() {
  if (place > 0) window.history.back();
  else navigate('/', { back: true });
}

export function useLocation() {
  const href = useSyncExternalStore(subscribe, snapshot);
  const url = new URL(href, window.location.origin);
  return { path: url.pathname, search: url.searchParams, href };
}

/**
 * A search field's text, which lives in the URL as `?q=` once typing pauses (or at once, with `commit`). So Back from a
 * result returns to the same ones.
 */
export function useUrlSearch(path: string, search: URLSearchParams) {
  const query = search.get('q') ?? '';
  const [text, setText] = useState(query);
  const commit = () => navigate(withQuery(path, { q: text.trim() }), { replace: true });
  useEffect(() => {
    if (text.trim() === query) return;
    const timer = setTimeout(commit, 200);
    return () => clearTimeout(timer);
  }, [text, query]); // Not `commit`, a new function on every render
  return { query, text, setText, commit };
}

export function Link({
  to,
  back,
  onClick,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; back?: boolean }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to, { back });
  };
  return <a href={to} onClick={handle} {...rest} />;
}

