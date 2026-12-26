import type { AppStatus, Pick } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type MouseEvent } from 'react';
import type { ForWhomKind } from '../../components/ForWhom';
import { useToast, type ToastAction } from '../../components/Toast';
import { errorMessage, refreshQuestions, removeFromWatchlist, sendFeedback, undoAll } from '../../lib/api';
import { fallBackIfStillHere, serverName, vibrate, type WatchLink } from '../../lib/format';
import { markMessage, stillMarkedMessage, unwatchlistMessage, withWatchlist, type Decline } from '../../lib/marks';
import { justArrived } from '../../lib/router';
import type { PickQueue } from './usePickQueue';

/** After one of the pick's buttons, the others wait this long: the next pick is under the finger at once. */
const DOUBLE_TAP_MS = 300;

/** The movie "We're watching this" is on for, since when, and what was saved, to take it back. */
interface Watching {
  movieId: number;
  at: number;
  ids: number[];
}

/**
 * What a pick's buttons do: each mark takes effect on screen at once, is saved, says how it went in a toast with Undo,
 * and refreshes what it changes. Watching together, Seen it, Watchlist and Never first `ask` who they're for, and so
 * does taking a movie off the watchlist.
 */
export function usePickActions({
  queue,
  status,
  ask,
}: {
  queue: PickQueue;
  status: AppStatus | undefined;
  ask: (kind: ForWhomKind, pick: Pick) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const people = status?.profile ? [status.profile, ...status.together] : [];
  const together = people.length > 1;
  const name = serverName(status?.server);
  const server = status?.server ?? null;

  // The actions ignore the second tap of a double tap, whether it opened this screen (the bar sits where answers were)
  // or marked the pick before this one.
  const acted = useRef(-Infinity);
  const doubleTap = () => justArrived() || performance.now() - acted.current < DOUBLE_TAP_MS;

  // The movies passed on here, by id, minus the ones undone: what "What's wrong with these?" goes by.
  const [passed, setPassed] = useState<number[]>([]);

  // `target`: a pick from "Other good picks", marked from its poster's menu; otherwise the pick on screen.
  const decline = (kind: Decline, profileIds?: number[], target?: Pick) => {
    const pick = target ?? queue.current;
    if (!pick || doubleTap()) return;
    if (together && kind !== 'skipped' && !profileIds) {
      ask(kind, pick);
      return;
    }
    acted.current = performance.now();
    const who = profileIds?.flatMap((id) => people.find((p) => p.id === id)?.name ?? []);
    vibrate();
    const take = () => {
      const back = queue.take(pick);
      if (kind !== 'skipped') return back;
      const others = (ids: number[]) => ids.filter((id) => id !== pick.movie.id);
      setPassed((ids) => [...others(ids), pick.movie.id]);
      return () => {
        back();
        setPassed(others);
      };
    };
    // Undo puts it back where it was.
    let putBack = take();
    // A skip only demotes the movie; the other marks change what the questions can offer
    // (and Seen it adds to "Something like…"'s recently watched), and so does undoing them.
    const refresh = () => {
      if (kind !== 'skipped') refreshQuestions(qc);
    };
    // The pick is back at once. What couldn't be undone is still marked, so it goes again, with Undo to try once more.
    const undo = (ids: number[]): ToastAction => ({
      kind: 'undo',
      run: () => {
        putBack();
        void undoAll(ids).then(({ left, error }) => {
          refresh();
          if (!left.length) return;
          const why = error ? errorMessage(error) : stillMarkedMessage(kind, pick.movie.title, server);
          const some = left.length < ids.length;
          if (!some) putBack = take();
          toast({ message: some ? `Undone, but not for everyone. ${why}` : why, action: undo(left) });
        });
      },
    });
    sendFeedback(pick.movie.id, kind, { profileIds })
      .then(({ ids, server: result }) => {
        refresh();
        toast({
          message: markMessage(kind, pick.movie.title, result, server, who),
          action: undo(ids),
        });
      })
      .catch((err) => {
        // Nothing was saved, so the pick stays to be marked again.
        putBack();
        toast({ message: errorMessage(err) });
      });
  };

  // Takes the pick off the watchlist (watching together, off the watchlists the sheet names). It stays on screen.
  const unwatchlist = (profileIds?: number[], target?: Pick) => {
    const pick = target ?? queue.current;
    if (!pick || doubleTap()) return;
    if (together && !profileIds) {
      ask('unwatchlist', pick);
      return;
    }
    acted.current = performance.now();
    const targets = profileIds ?? people.map((p) => p.id);
    const names = (ids: number[]) => people.filter((p) => ids.includes(p.id)).map((p) => p.name);
    vibrate();
    queue.replace(withWatchlist(pick, pick.onWatchlistOf.filter((id) => !targets.includes(id)), people));
    removeFromWatchlist(pick.movie.id, profileIds)
      .then(({ server: result, onWatchlistOf }) => {
        const after = withWatchlist(pick, onWatchlistOf, people);
        queue.replace(after);
        refreshQuestions(qc);
        const off = targets.filter((id) => !onWatchlistOf.includes(id));
        const kept = targets.filter((id) => onWatchlistOf.includes(id));
        toast({
          message: unwatchlistMessage(pick.movie.title, result, server, { off: names(off), kept: names(kept), together }),
          // Nothing to undo when it stayed on.
          action: off.length
            ? {
                kind: 'undo',
                run: () => {
                  queue.replace(pick);
                  sendFeedback(pick.movie.id, 'later', together ? { profileIds: off } : {})
                    .then((res) => {
                      refreshQuestions(qc);
                      if (res.server === 'failed') toast({ message: `Undone here, but ${name} couldn't be updated` });
                    })
                    .catch((err) => {
                      queue.replace(after);
                      toast({ message: errorMessage(err) });
                    });
                },
              }
            : undefined,
        });
      })
      .catch((err) => {
        // Nothing changed, so the pick is as it was.
        queue.replace(pick);
        toast({ message: errorMessage(err) });
      });
  };

  // Without a media server there's nowhere to open the movie, and no history that would show it was watched: "We're
  // watching this" is saved the way a tap on Watch is, stays on, and a second tap takes it back.
  const [watching, setWatching] = useState<Watching | null>(null);
  const stopWatching = (was: Watching) => {
    setWatching(null);
    void undoAll(was.ids).then(({ left, error }) => {
      if (!left.length) return;
      setWatching({ ...was, ids: left });
      toast({ message: errorMessage(error) });
    });
  };
  const toggleWatching = () => {
    const movie = queue.current?.movie;
    if (!movie || doubleTap()) return;
    acted.current = performance.now();
    if (watching?.movieId === movie.id) {
      // Not before it's saved, which is when there's something to take back.
      if (watching.ids.length) stopWatching(watching);
      return;
    }
    vibrate();
    const started: Watching = { movieId: movie.id, at: Date.now(), ids: [] };
    setWatching(started);
    sendFeedback(movie.id, 'accepted')
      .then(({ ids }) => {
        const now = { ...started, ids };
        setWatching(now);
        toast({
          message: `Enjoy ${movie.title}! Say how it was afterwards, so it doesn't come up again.`,
          action: { kind: 'undo', run: () => stopWatching(now) },
        });
      })
      .catch((err) => {
        setWatching(null);
        toast({ message: errorMessage(err) });
      });
  };

  // The tap on the link itself does the navigation; this only records it.
  const watch = (e: MouseEvent<HTMLAnchorElement>, link: WatchLink) => {
    if (doubleTap()) {
      e.preventDefault();
      return;
    }
    if (!queue.current) return;
    sendFeedback(queue.current.movie.id, 'accepted', { keepalive: true }).catch(() => {});
    if (link.fallback) fallBackIfStillHere(link.fallback);
  };

  return { people, passed, decline, unwatchlist, watch, watching, toggleWatching };
}
