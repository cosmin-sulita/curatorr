import { ChevronLeft, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { CenteredState, Shell } from '../../components/Shell';
import { Button } from '../../components/ui';
import { navigate } from '../../lib/router';

/**
 * Nothing left to show: every pick was passed on (`hadPicks`), or nothing matched at all. Says why in the words of how
 * the picks were asked for (answers, a shortcut, "Something like…"), and how to go on. Back leads to the picks from
 * before when these are the ones after saying what was wrong with those (`limited`).
 */
export function NoPicks({
  hadPicks,
  like,
  likeTitle,
  shortcut,
  limited,
  lookAgain,
  looking,
  children,
}: {
  hadPicks: boolean;
  like: boolean;
  likeTitle: string | undefined;
  shortcut: boolean;
  limited: boolean;
  lookAgain: () => void;
  looking: boolean;
  /** "What's wrong with these?", when there's something to say. */
  children?: ReactNode;
}) {
  let title = hadPicks ? "That's every match" : 'Nothing fits those answers';
  let hint = hadPicks ? 'You passed on all of them. Change an answer or look again.' : 'Try a different combination of answers.';
  if (limited) {
    if (!hadPicks) title = 'Nothing else fits';
    hint = `${hadPicks ? 'You passed on all of them. Look again, or go' : 'Go'} back to the picks from before.`;
  } else if (like) {
    if (!hadPicks) title = 'Nothing like that left to watch';
    hint = hadPicks
      ? 'You passed on all of them. Pick another movie or look again.'
      : `You've seen everything like ${likeTitle ?? 'it'}, or it stays out of your picks. Try another movie.`;
  } else if (shortcut) {
    if (!hadPicks) title = 'Nothing to pick right now';
    hint = hadPicks ? 'You passed on all of them. Look again, or answer the questions instead.' : 'Answer the questions instead.';
  }
  return (
    <Shell>
      <CenteredState title={title}>
        <p className="text-muted">{hint}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <Button variant="primary" onClick={() => window.history.back()}>
            <ChevronLeft className="size-4" /> {shortcut || limited ? 'Back' : like ? 'Pick another movie' : 'Change answers'}
          </Button>
          {children}
          {hadPicks && (
            <Button onClick={lookAgain} loading={looking}>
              Look again
            </Button>
          )}
          <Button variant="ghost" onClick={() => navigate('/', { back: true })}>
            <RotateCcw className="size-4" /> Start over
          </Button>
        </div>
      </CenteredState>
    </Shell>
  );
}
