import type { ListedMovie, VerdictKind } from '@curatorr/shared';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
import { useId, type MouseEventHandler } from 'react';
import { VERDICTS } from '../lib/marks';
import { Button, Img, PICTURE, sized } from './ui';

/** A movie with what they can say of it, Loved it, Fine or Not for me, and ✕. `chosen` is what they said. */
export function VerdictCard({
  movie,
  title,
  subtitle,
  chosen,
  onAnswer,
  onClose,
  closeLabel,
}: {
  movie: ListedMovie;
  title: string;
  subtitle: string | number | null;
  chosen?: VerdictKind;
  onAnswer: (kind: VerdictKind) => void;
  onClose: MouseEventHandler<HTMLButtonElement>;
  closeLabel: string;
}) {
  const id = useId();
  return (
    // ring-inset: the card clips while it opens and closes, which would cut off an outer ring.
    <div role="group" aria-labelledby={id} className="rounded-2xl bg-surface p-4 ring-1 ring-line ring-inset">
      <div className="flex items-start gap-4">
        {/* The next movie fades in over the same buttons, which keep the keyboard's focus. */}
        <motion.div
          key={`${movie.id} ${title}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex min-w-0 flex-1 items-center gap-4"
        >
          <Img
            src={sized(movie.posterUrl, PICTURE.fan)}
            className="h-16 w-11 shrink-0 rounded-md object-cover ring-1 ring-black/40"
          />
          <div className="min-w-0 flex-1">
            <p id={id} className="leading-snug font-semibold text-balance">
              {title}
            </p>
            <p className="text-sm text-muted">{subtitle}</p>
          </div>
        </motion.div>
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="press-dim -mt-3 -mr-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-white/5 hover:text-fg"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {VERDICTS.map(({ kind, label }) => (
          // On a narrow phone a label may use the button's padding, but never a second line. So there's no room for an
          // icon on the chosen one either: a ring that stands out says which it is.
          <Button
            key={kind}
            variant={kind === chosen ? 'selected' : 'secondary'}
            aria-pressed={chosen && kind === chosen}
            onClick={() => onAnswer(kind)}
            className={clsx('whitespace-nowrap', kind === chosen && 'inset-ring inset-ring-indigo-400')}
          >
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
