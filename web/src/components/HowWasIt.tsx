import { daysAgoLabel, type HowWasIt, type ReplyKind } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useInView } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { errorMessage, refreshQuestions, sendFeedback, undoFeedback, useStatus, wizardQuery } from '../lib/api';
import { vibrate } from '../lib/format';
import { howWas, replyMessage } from '../lib/marks';
import { holdTaps, justArrived } from '../lib/router';
import { focusTitle } from './Title';
import { useToast, type ToastAction } from './Toast';
import { VerdictCard } from './VerdictCard';

/** Where the first question is kept, with whom to ask about which movie. */
const FIRST_QUESTION = wizardQuery('genre', {}).queryKey;

const keyOf = (ask: HowWasIt) => `${ask.profileId}:${ask.movie.id}`;

/**
 * "How was Heat?", above the first question's answers: about the movies those picking watched lately, one at a time and
 * each person in turn, until they've said or closed it.
 */
export function HowWasItCard({ asks }: { asks: HowWasIt[] }) {
  const { data: status } = useStatus();
  const reply = useReply();
  const people = status?.profile ? [status.profile, ...status.together] : [];
  const nameOf = (id: number) => people.find((p) => p.id === id)?.name;
  // The card can come late: what they watched was only just read, or an Undo brings it back. It then waits until its
  // place is on screen, since it would push down whatever they're looking at further on.
  const place = useRef<HTMLParagraphElement>(null);
  const inView = useInView(place);
  const [open, setOpen] = useState(asks.length > 0);
  // Never about someone who isn't here: that Undo can come just after the profile changed.
  const ask = open || inView ? asks.find((a) => nameOf(a.profileId)) : undefined;
  const key = ask && keyOf(ask);
  const who = ask && people.length > 1 ? nameOf(ask.profileId) : undefined;
  const question = ask && howWas(ask.movie.title, who);

  // It came, went on to the next movie, or closed: what's under the finger changed, so taps wait a moment.
  const card = useRef<HTMLDivElement>(null);
  const shown = useRef(key);
  const [next, setNext] = useState('');
  useLayoutEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    setOpen(Boolean(key));
    holdTaps();
    // Answering leaves focus on the button, so screen readers are told what it asks next. After the last one the
    // buttons go, and focus with them: it carries on from the title.
    setNext(question ?? '');
    if (!key && card.current?.contains(document.activeElement)) focusTitle();
  }, [key]); // `question` only changes with it

  const answer = (kind: ReplyKind) => {
    if (!ask || justArrived()) return;
    vibrate();
    reply(ask, kind, who);
  };

  return (
    <>
      <p ref={place} className="sr-only" aria-live="polite">
        {next}
      </p>
      {/* The card arrives with the question; only one that comes later expands in. */}
      <AnimatePresence initial={false}>
        {ask && question && (
          <motion.div
            ref={card}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="pb-3">
              <VerdictCard
                movie={ask.movie}
                title={question}
                subtitle={`Watched ${daysAgoLabel(ask.daysAgo)}`}
                onAnswer={answer}
                onClose={() => answer('dismissed')}
                closeLabel={`Don't ask about ${ask.movie.title}`}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * Saves what "How was it?" gets back. The next question shows at once, a toast says how it went and offers Undo, and
 * what it changes refreshes. A question that couldn't be answered, or whose answer is taken back, is asked again.
 */
function useReply() {
  const qc = useQueryClient();
  const toast = useToast();
  // How many are on their way: a refresh before the last one is saved would ask what was just answered.
  const sending = useRef(0);

  const change = (update: (asks: HowWasIt[]) => HowWasIt[]) => {
    // So would one already under way.
    void qc.cancelQueries({ queryKey: FIRST_QUESTION });
    qc.setQueryData(FIRST_QUESTION, (d) => d && { ...d, howWasIt: update(d.howWasIt ?? []) });
  };
  const others = (ask: HowWasIt, asks: HowWasIt[]) => asks.filter((a) => keyOf(a) !== keyOf(ask));
  const take = (ask: HowWasIt) => change((asks) => others(ask, asks));
  const putBack = (ask: HowWasIt) => change((asks) => [ask, ...others(ask, asks)]);
  const settled = () => {
    if (--sending.current === 0) refreshQuestions(qc);
  };

  const undo = (ask: HowWasIt, id: number): ToastAction => ({
    kind: 'undo',
    run: () => {
      sending.current++;
      putBack(ask);
      undoFeedback(id)
        .catch((err) => {
          // It's still answered, with Undo to try once more.
          take(ask);
          toast({ message: errorMessage(err), action: undo(ask, id) });
        })
        .finally(settled);
    },
  });

  return (ask: HowWasIt, kind: ReplyKind, who?: string) => {
    sending.current++;
    take(ask);
    sendFeedback(ask.movie.id, kind, { profileIds: [ask.profileId] })
      .then(({ id }) => toast({ message: replyMessage(kind, ask.movie.title, who), action: undo(ask, id) }))
      .catch((err) => {
        putBack(ask);
        toast({ message: errorMessage(err) });
      })
      .finally(settled);
  };
}
