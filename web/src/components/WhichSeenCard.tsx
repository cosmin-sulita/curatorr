import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { closeWhichSeen, errorMessage, wizardQuery } from '../lib/api';
import { WHICH_SEEN } from '../lib/marks';
import { holdTaps, justArrived, Link } from '../lib/router';
import { focusTitle } from './Title';
import { useToast } from './Toast';

const FIRST_QUESTION = wizardQuery('genre', {}).queryKey;

/**
 * "Which have you seen?", above the first question's answers: for someone new, until they tick a movie or close it. It
 * only comes with the question. Offered later, after "How was it?" say, it waits for the next time, or it would push
 * down what they're about to tap.
 */
export function WhichSeenCard({ offered }: { offered: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [came] = useState(offered);
  const open = came && offered;
  const card = useRef<HTMLDivElement>(null);
  const was = useRef(open);

  // It went, so what's under the finger changed: taps wait a moment.
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    holdTaps();
    if (!open && card.current?.contains(document.activeElement)) focusTitle();
  }, [open]);

  const offer = (whichSeen: boolean) => {
    // A refresh under way would bring it back for a moment.
    void qc.cancelQueries({ queryKey: FIRST_QUESTION });
    qc.setQueryData(FIRST_QUESTION, (d) => d && { ...d, whichSeen });
  };
  const close = async () => {
    if (justArrived()) return;
    offer(false);
    try {
      await closeWhichSeen();
      toast({ message: "It's in Settings, under Seen it, whenever you want it" });
    } catch (err) {
      offer(true);
      toast({ message: errorMessage(err) });
    }
  };

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          ref={card}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden"
        >
          {/* ring-inset: the wrapper clips while it animates, which would cut off an outer ring. */}
          <div className="mb-3 flex items-start rounded-2xl bg-surface ring-1 ring-line ring-inset">
            <Link
              to={WHICH_SEEN}
              onClick={(e) => justArrived() && e.preventDefault()}
              className="press-row flex min-w-0 flex-1 items-center gap-4 rounded-2xl py-3 pl-4 transition"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-indigo-300">
                <ListChecks className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block leading-snug font-semibold">Which have you seen?</span>
                <span className="block text-sm text-muted">They'll stay out of your picks</span>
              </span>
            </Link>
            <button
              type="button"
              onClick={close}
              aria-label="Hide “Which have you seen?”"
              className="press-dim mt-1 mr-1 grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-white/5 hover:text-fg"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
