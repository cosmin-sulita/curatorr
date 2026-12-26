import type { AppStatus, Deciding } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { decide, errorMessage, useDeciding } from '../lib/api';
import { barText, barTopic, DECIDE, invitation, isOpen, rules } from '../lib/deciding';
import { holdTaps, justArrived, navigate } from '../lib/router';
import { readStored, writeStored } from '../lib/storage';
import { ENTRANCE_SPRING } from '../lib/wizard';
import { Dialog } from './Dialog';
import { useToast } from './Toast';
import { Avatar, Button } from './ui';

/** The last one this device said Not now to, and what its bar said last when it was closed. */
const NOT_NOW = 'curatorr:notNow';
const BAR_CLOSED = 'curatorr:decidingBarClosed';

/** Whoever has seen this doesn't need the bar to say so. */
export const hideBar = (d: Deciding) => writeStored(BAR_CLOSED, barTopic(d, true));

/** While a dialog or a menu is up, or they're typing, the invitation waits. */
const busy = () =>
  document.querySelector('[aria-modal="true"], [role="menu"]') !== null || document.activeElement instanceof HTMLInputElement;

/**
 * "Decide from every phone", on any other screen: whoever was picked to decide along is asked once, and a bar leads there
 * after Not now, and back there for someone who's in. `covered`: a screen over everything, which they finish first.
 */
export function DecidingInvite({ status, path, covered = false }: { status: AppStatus; path: string; covered?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useDeciding();
  const profileId = status.profile?.id;
  const d = path !== DECIDE && profileId ? data?.deciding : null;
  const [notNow, setNotNow] = useState(() => readStored(NOT_NOW));
  const [closed, setClosed] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const joined = Boolean(d?.people.find((p) => p.id === profileId)?.joined);
  const invited = d && !joined && isOpen(d) ? d : null;
  const asks = invited && notNow !== invited.id && !covered ? invited.id : null;

  // Which one the sheet is open for.
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!asks) return setOpen(null);
    const show = () => {
      if (busy()) return;
      window.clearInterval(timer);
      setOpen(asks);
    };
    const timer = window.setInterval(show, 500);
    show();
    return () => window.clearInterval(timer);
  }, [asks]);

  const topic = d ? barTopic(d, joined) : null;
  const barClosed = topic === closed || topic === readStored(BAR_CLOSED);
  const onBar = d && !covered && !barClosed && (joined || (invited && !asks)) ? d : null;
  // The bar comes and goes above the screen, which moves what's under the finger.
  const barId = onBar?.id;
  const was = useRef(barId);
  useLayoutEffect(() => {
    if (was.current !== barId) holdTaps();
    was.current = barId;
  }, [barId]);

  const notThisTime = () => {
    if (!asks || joining || justArrived()) return;
    writeStored(NOT_NOW, asks);
    setNotNow(asks);
  };
  const join = async (id: string) => {
    if (joining || justArrived()) return;
    setJoining(true);
    try {
      await decide(qc, id, { do: 'join' });
      navigate(DECIDE);
    } catch (err) {
      toast({ message: errorMessage(err) });
    } finally {
      setJoining(false);
    }
  };
  const closeBar = () => {
    if (!topic || justArrived()) return;
    writeStored(BAR_CLOSED, topic);
    setClosed(topic);
  };
  return (
    <>
      {onBar && profileId && (
        <div className="relative z-10 mx-auto max-w-3xl px-safe-4 pb-4 sm:px-safe-6">
          <div className="flex items-center rounded-2xl bg-surface py-1 pr-1 pl-4 ring-1 ring-line">
            <p className="min-w-0 flex-1 py-1 pr-3 text-sm">{barText(onBar, profileId)}</p>
            {joined ? (
              <Button size="sm" className="h-11!" onClick={() => !justArrived() && navigate(DECIDE)}>
                Open
              </Button>
            ) : (
              <Button size="sm" className="h-11!" onClick={() => void join(onBar.id)} loading={joining}>
                Join
              </Button>
            )}
            <button
              onClick={closeBar}
              aria-label="Hide this"
              className="press-dim grid size-11 shrink-0 place-items-center text-muted transition hover:text-fg"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </div>
      )}
      <AnimatePresence>
        {invited && open === invited.id && asks && profileId && (
          <Invitation
            key={invited.id}
            d={invited}
            profileId={profileId}
            joining={joining}
            onJoin={() => void join(invited.id)}
            onClose={notThisTime}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function Invitation({
  d,
  profileId,
  joining,
  onJoin,
  onClose,
}: {
  d: Deciding;
  profileId: number;
  joining: boolean;
  onJoin: () => void;
  onClose: () => void;
}) {
  // It opens by itself, over whatever they were about to tap.
  useLayoutEffect(holdTaps, []);
  return (
    <Dialog
      labelledBy="invitation-title"
      onClose={onClose}
      focusSelf
      className="flex items-end justify-center bg-ink/70 backdrop-blur-sm md:items-center"
    >
      <motion.div
        className="max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-surface px-5 pt-6 pb-safe text-center ring-1 ring-line md:rounded-3xl md:pb-6"
        initial={{ y: 40 }}
        animate={{ y: 0 }}
        exit={{ y: 40 }}
        transition={ENTRANCE_SPRING}
      >
        <div className="flex justify-center">
          {d.people.map((p, i) => (
            <Avatar key={p.id} name={p.name} src={p.avatarUrl} className={`size-14 ring-4 ring-surface ${i > 0 ? '-ml-4' : ''}`} />
          ))}
        </div>
        <h2 id="invitation-title" className="mt-4 font-display text-3xl text-balance">
          {invitation(d, profileId)}
        </h2>
        <p className="mt-2 text-muted">{rules(d)}</p>
        <div className="mt-6 grid grid-cols-2 gap-3 pb-4 md:pb-0">
          <Button variant="ghost" size="lg" onClick={onClose}>
            Not now
          </Button>
          <Button variant="primary" size="lg" onClick={onJoin} loading={joining}>
            Join
          </Button>
        </div>
      </motion.div>
    </Dialog>
  );
}
