import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { arrivals } from '../lib/router';

// Whether any screen has shown its title yet, and the move whose title last took focus.
let opened = false;
let seen = 0;

/**
 * A screen's heading. It names the page, for the tab, the history and screen readers, and takes focus when the screen
 * changed: the button that led here is gone, so a screen reader would say nothing, and Tab would start over from the
 * top of the page. Not as the app opens, nor while a dialog is up.
 */
export function Title({ children, className }: { children: string; className?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = `${children} · Curatorr`;
    return () => {
      document.title = 'Curatorr';
    };
  }, [children]);

  useEffect(() => {
    const opening = !opened;
    const moved = arrivals() !== seen;
    const lost = !document.activeElement || document.activeElement === document.body;
    opened = true;
    seen = arrivals();
    if (opening || !(moved || lost) || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <h1 ref={heading} tabIndex={-1} className={clsx('font-display focus:outline-none', className)}>
      {children}
    </h1>
  );
}
