import type { WrongReason } from '@curatorr/shared';
import { CalendarClock, Hourglass, Weight, type LucideIcon } from 'lucide-react';
import { motion } from 'motion/react';
import { useRef } from 'react';
import { wrongCopy } from '../lib/criteria';
import { ENTRANCE_SPRING, tapped, type Going } from '../lib/wizard';
import { Dialog } from './Dialog';
import { Button, Spinner } from './ui';

const ICONS: Record<WrongReason['id'], LucideIcon> = { long: Hourglass, heavy: Weight, old: CalendarClock };

/** The second tap of a double tap on what opened the sheet lands on the backdrop, and would close it again. */
const DOUBLE_TAP_MS = 300;

/**
 * "What's wrong with these?", after passing on a few picks: tapping a reason goes to other picks without it. It stays
 * open while those load (`going`, by the reason's id). Render it outside Shell, like every overlay.
 */
export function WhatsWrong({
  reasons,
  going,
  onPress,
  onChoose,
  onClose,
}: {
  reasons: WrongReason[];
  going: Going | null;
  /** A finger landed on a reason, before the tap completes. */
  onPress: (reason: WrongReason) => void;
  onChoose: (reason: WrongReason) => void;
  onClose: () => void;
}) {
  const opened = useRef(performance.now());
  // Nor once a reason is on its way: the picks would change under whoever closed it.
  const close = () => {
    if (!going && performance.now() - opened.current > DOUBLE_TAP_MS) onClose();
  };
  return (
    <Dialog
      labelledBy="whats-wrong-title"
      onClose={close}
      closeOnBackdrop
      className="flex items-end justify-center bg-ink/70 backdrop-blur-sm md:items-center"
    >
      <motion.div
        className="max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-surface px-5 pt-6 pb-safe ring-1 ring-line md:rounded-3xl md:pb-6"
        initial={{ y: 40 }}
        animate={{ y: 0 }}
        exit={{ y: 40 }}
        transition={ENTRANCE_SPRING}
      >
        <h2 id="whats-wrong-title" className="font-display text-3xl">
          What's wrong with these?
        </h2>
        <p className="mt-1 text-sm text-muted">Get other picks without it. Back returns to these.</p>
        <ul className="mt-5 grid gap-2">
          {reasons.map((reason, i) => {
            const { label, effect } = wrongCopy(reason);
            const state = tapped(going, reason.id);
            const Icon = ICONS[reason.id];
            return (
              <li key={reason.id}>
                <button
                  autoFocus={i === 0}
                  onPointerDown={() => onPress(reason)}
                  onClick={() => onChoose(reason)}
                  data-held={state || undefined}
                  className="press flex w-full items-center gap-4 rounded-2xl bg-white/5 px-4 py-3 text-left ring-1 ring-line transition hover:bg-white/10"
                >
                  {state === 'slow' ? <Spinner className="size-6" /> : <Icon className="size-6 text-indigo-200" aria-hidden />}
                  <span>
                    <span className="block font-semibold">{label}</span>
                    <span className="block text-sm text-muted">{effect}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-6 pb-4 md:pb-0">
          <Button variant="ghost" className="w-full" onClick={close}>
            Cancel
          </Button>
        </div>
      </motion.div>
    </Dialog>
  );
}
