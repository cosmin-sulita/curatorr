import type { WizardOptionsResponse } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarHeart, ListChecks, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closeWhichSeen, errorMessage, sawYearReview, useYearReview, wizardQuery } from '../lib/api';
import { WHICH_SEEN } from '../lib/marks';
import { holdTaps, justArrived, Link } from '../lib/router';
import { bestPosters, yearUrl } from '../lib/year';
import { PosterFan } from './FanCard';
import { focusTitle } from './Title';
import { useToast } from './Toast';

const FIRST_QUESTION = wizardQuery('genre', {}).queryKey;

/** "Which have you seen?", for someone new, until they tick a movie or close it. */
export function WhichSeenCard({ offered }: { offered: boolean }) {
  return (
    <OfferCard
      offered={offered}
      to={WHICH_SEEN}
      picture={<Plate icon={<ListChecks className="size-5" aria-hidden />} />}
      title="Which have you seen?"
      subtitle="They'll stay out of your picks"
      without={{ whichSeen: undefined }}
      save={closeWhichSeen}
      closed="It's in Settings, under Seen it, whenever you want it"
    />
  );
}

/** The year in review, around New Year, until they open it or close this. */
export function YearCard({ year }: { year: number | undefined }) {
  // The year it was offered for, while the card closes.
  const [came] = useState(year ?? 0);
  return (
    <OfferCard
      offered={year != null}
      to={yearUrl(came)}
      picture={<YearPosters year={came} />}
      title={`Your ${came} in review`}
      subtitle="What you watched, and who with"
      without={{ yearReview: undefined }}
      save={() => sawYearReview(came)}
      closed="It's in Settings, under Your picks and your year, whenever you want it"
    />
  );
}

/** Posters from the year. They come with the whole review, so the story opens at once. */
function YearPosters({ year }: { year: number }) {
  const { data, isPending } = useYearReview(year);
  const posters = bestPosters(data?.review ?? null);
  return posters.length > 0 || isPending ? (
    <PosterFan images={posters} small />
  ) : (
    <Plate icon={<CalendarHeart className="size-5" aria-hidden />} />
  );
}

const Plate = ({ icon }: { icon: ReactNode }) => (
  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-indigo-300">{icon}</span>
);

/**
 * Something to open, above the first question's answers, with ✕ to keep it away. It only comes with the question.
 * Offered later, after "How was it?" say, it waits for the next time, or it would push down what they're about to tap.
 */
function OfferCard({
  offered,
  to,
  picture,
  title,
  subtitle,
  without,
  save,
  closed,
}: {
  offered: boolean;
  to: string;
  picture: ReactNode;
  title: string;
  subtitle: string;
  /** What to take out of the first question's answer, so the card goes at once. */
  without: Partial<WizardOptionsResponse>;
  save: () => Promise<unknown>;
  /** Says where to find it after ✕. */
  closed: string;
}) {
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

  const close = async () => {
    if (justArrived()) return;
    // A refresh under way would bring it back for a moment.
    void qc.cancelQueries({ queryKey: FIRST_QUESTION });
    const before = qc.getQueryData(FIRST_QUESTION);
    qc.setQueryData(FIRST_QUESTION, (d) => d && { ...d, ...without });
    try {
      await save();
      toast({ message: closed });
    } catch (err) {
      const back = Object.fromEntries(Object.keys(without).map((k) => [k, before?.[k as keyof WizardOptionsResponse]]));
      qc.setQueryData(FIRST_QUESTION, (d) => d && { ...d, ...back });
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
              to={to}
              onClick={(e) => justArrived() && e.preventDefault()}
              className="press-row flex min-w-0 flex-1 items-center gap-4 rounded-2xl py-3 pl-4 transition"
            >
              {picture}
              <span className="min-w-0 flex-1">
                <span className="block leading-snug font-semibold">{title}</span>
                <span className="block text-sm text-muted">{subtitle}</span>
              </span>
            </Link>
            <button
              type="button"
              onClick={close}
              aria-label={`Hide “${title}”`}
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
