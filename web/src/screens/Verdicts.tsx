import { isVerdict, type ListedMovie, type ReplyKind, type VerdictKind } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type MouseEvent } from 'react';
import { ListPage, passFocusOn } from '../components/ListPage';
import { useToast, type ToastAction } from '../components/Toast';
import { VerdictCard } from '../components/VerdictCard';
import { errorMessage, refreshQuestions, sendFeedback, useHidden } from '../lib/api';
import { vibrate } from '../lib/format';
import { replyMessage, takenBackMessage, VERDICT_LIST } from '../lib/marks';
import { holdTaps, justArrived } from '../lib/router';

/** What the profile said when asked "How was it?", newest first: another answer changes it, and ✕ takes it back. */
export function VerdictsScreen() {
  const marked = useHidden();
  const qc = useQueryClient();
  const toast = useToast();
  // What was changed here, which shows at once and holds while the list reloads: a reload that started before a second
  // change went through mustn't bring the first one back for a moment.
  const [changed, setChanged] = useState<ReadonlyMap<number, ReplyKind>>(() => new Map());
  const answers =
    marked.data?.flatMap(({ movie, kind: saved }) => {
      if (!isVerdict(saved)) return [];
      const kind = changed.get(movie.id) ?? saved;
      return isVerdict(kind) ? [{ movie, kind }] : [];
    }) ?? [];

  /** Saves `to` in place of `from`. One that fails goes back, unless they've changed it again since. */
  const save = (movie: ListedMovie, from: ReplyKind, to: ReplyKind) => {
    setChanged((c) => new Map(c).set(movie.id, to));
    return sendFeedback(movie.id, to)
      .catch((err) => {
        setChanged((c) => (c.get(movie.id) === to ? new Map(c).set(movie.id, from) : c));
        throw err;
      })
      .finally(() => refreshQuestions(qc));
  };

  const undo = (movie: ListedMovie, said: VerdictKind, now: ReplyKind): ToastAction => ({
    kind: 'undo',
    // An answer that was taken back isn't on the page any more, so one that can't be undone offers Undo again.
    run: () =>
      save(movie, now, said).catch((err) => toast({ message: errorMessage(err), action: undo(movie, said, now) })),
  });

  const change = (movie: ListedMovie, said: VerdictKind, to: ReplyKind) => {
    vibrate();
    save(movie, said, to)
      .then(() => {
        const message = to === 'dismissed' ? takenBackMessage(movie.title) : replyMessage(to, movie.title);
        toast({ message, action: undo(movie, said, to) });
      })
      .catch((err) => toast({ message: errorMessage(err) }));
  };

  const takeBack = (movie: ListedMovie, said: VerdictKind, e: MouseEvent<HTMLButtonElement>) => {
    // The next movie moves up under the finger, so a double tap would take that one back too.
    if (justArrived()) return;
    holdTaps();
    passFocusOn(e.currentTarget);
    // It stays closed, or the first question would ask again.
    change(movie, said, 'dismissed');
  };

  return (
    <ListPage list={VERDICT_LIST} movies={answers} grid="gap-3 md:grid-cols-2">
      {({ movie, kind }) => (
        <VerdictCard
          movie={movie}
          title={movie.title}
          subtitle={movie.year}
          chosen={kind}
          onAnswer={(to) => !justArrived() && to !== kind && change(movie, kind, to)}
          onClose={(e) => takeBack(movie, kind, e)}
          closeLabel={`Take back your answer about ${movie.title}`}
        />
      )}
    </ListPage>
  );
}
