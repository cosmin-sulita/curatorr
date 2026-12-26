import { useSyncExternalStore } from 'react';

const MINUTE = 60_000;

/** Calls back as each minute begins, and on coming back to the app: a phone's timers stand still while it's away. */
function eachMinute(onChange: () => void) {
  let timer = 0;
  const tick = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(tick, MINUTE - (Date.now() % MINUTE));
    onChange();
  };
  tick();
  document.addEventListener('visibilitychange', tick);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', tick);
  };
}

const thisMinute = () => Math.floor(Date.now() / MINUTE) * MINUTE;

/** The time to the minute. What uses it is drawn again each minute, so keep that small. */
export const useMinute = () => useSyncExternalStore(eachMinute, thisMinute);
