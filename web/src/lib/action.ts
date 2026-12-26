import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

/**
 * A change a form or button makes: whether it's under way, and what went wrong last time. `run` resolves to whether
 * the change went through, so the caller can carry on; the error is shown by the caller (a Notice, mostly).
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/**
 * A button that asks before it does something: the question takes its place while `asking`, and takes focus with it.
 * Once the question is gone, focus is back on the button (`trigger`), not at the top of the page. `busy`: what it does is
 * under way, and the button can't take focus yet.
 */
export function useAsk(busy = false) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) asked.current = true;
    else if (asked.current && !busy) {
      asked.current = false;
      // Unless they've moved on to something else meanwhile.
      if (!document.activeElement || document.activeElement === document.body) trigger.current?.focus({ preventScroll: true });
    }
  }, [asking, busy]);
  return { asking, setAsking, trigger };
}
