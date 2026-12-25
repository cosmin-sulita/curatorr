import type { Profile } from '@curatorr/shared';
import clsx from 'clsx';
import { Delete } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Avatar, Button, Spinner } from './ui';

/**
 * Four digits for a profile: entering its PIN on "Who's watching?", or choosing one in Settings. It sends the PIN
 * once the fourth digit is in. On a phone held sideways the keys go beside the rest, so 0 stays on the screen. Render
 * it outside `<Shell>`, like every fixed overlay.
 */
export function PinPad({
  profile,
  title,
  subtitle,
  error,
  busy,
  footer,
  onSubmit,
  onCancel,
}: {
  profile: Pick<Profile, 'name' | 'avatarUrl'>;
  title: string;
  subtitle: string;
  error: string | null;
  busy: boolean;
  /** Under the keys, e.g. Settings' "Remove the PIN". */
  footer?: ReactNode;
  onSubmit: (pin: string) => void;
  onCancel: () => void;
}) {
  const [pin, setPin] = useState('');

  const press = (digit: string) => {
    if (busy) return;
    const next = (pin + digit).slice(0, 4);
    setPin(next);
    if (next.length === 4) {
      onSubmit(next);
      setPin('');
    }
  };

  return (
    <Dialog
      label={title}
      onClose={onCancel}
      className="flex touch-none overflow-y-auto overscroll-contain bg-ink/85 px-safe-4 backdrop-blur-md short:touch-pan-y"
      onKeyDown={(e) => {
        if (/^\d$/.test(e.key)) press(e.key);
        if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      }}
    >
      {/* Centred by its margins, so a screen too short for it scrolls from the top. */}
      <div className="m-auto flex w-full max-w-xs flex-col items-center py-4 short:max-w-2xl short:flex-row short:justify-center short:gap-10 short:py-2">
        <div className="flex flex-col items-center short:w-64">
          <Avatar name={profile.name} src={profile.avatarUrl} className="size-20 short:size-16" />
          <h2 className="mt-4 text-center text-lg font-semibold">{title}</h2>
          <p className="mt-1 text-center text-sm text-muted">{subtitle}</p>
          {/* The dots for the eye, and the count in words for screen readers. */}
          <p className="sr-only" aria-live="polite">
            {pin.length ? `${pin.length} of 4 digits entered` : ''}
          </p>
          <div className="mt-6 flex gap-3 short:mt-4" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={clsx('size-3.5 rounded-full transition', i < pin.length ? 'bg-fg' : 'bg-raised ring-1 ring-line')} />
            ))}
          </div>
          {/* Two lines for checking and errors, so neither moves the pad. */}
          <p className="mt-2 flex min-h-10 items-center text-center text-sm text-balance text-red-300" role="alert">
            {busy ? <Spinner className="size-5" /> : error}
          </p>
        </div>
        <div className="mt-2 flex flex-col items-center gap-4 short:mt-0 short:gap-1">
          <div className="grid grid-cols-3 gap-3 short:gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <PadKey key={d} onClick={() => press(d)} autoFocus={d === '1'}>
                {d}
              </PadKey>
            ))}
            <Button variant="ghost" className="h-16 short:h-14" onClick={onCancel}>
              Cancel
            </Button>
            <PadKey onClick={() => press('0')}>0</PadKey>
            <button
              className="grid h-16 place-items-center rounded-2xl text-muted transition hover:bg-white/5 press short:h-14"
              onClick={() => setPin((p) => p.slice(0, -1))}
              aria-label="Delete digit"
            >
              <Delete className="size-6" />
            </button>
          </div>
          {footer}
        </div>
      </div>
    </Dialog>
  );
}

function PadKey({ children, onClick, autoFocus }: { children: string; onClick: () => void; autoFocus?: boolean }) {
  return (
    <button
      autoFocus={autoFocus}
      onClick={onClick}
      className="grid h-16 w-20 short:h-14 place-items-center rounded-2xl bg-surface text-2xl font-semibold tabular-nums ring-1 ring-line transition hover:bg-raised press"
    >
      {children}
    </button>
  );
}
