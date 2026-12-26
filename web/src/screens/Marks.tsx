import type { MarkedMovie } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type MouseEvent } from 'react';
import { ListPage, passFocusOn } from '../components/ListPage';
import { useToast, type ToastAction } from '../components/Toast';
import { Img, PICTURE, sized } from '../components/ui';
import {
  errorMessage,
  refreshQuestions,
  removeFromWatchlist,
  restoreMark,
  sendFeedback,
  useHidden,
  useStatus,
} from '../lib/api';
import { serverName } from '../lib/format';
import { MARK_LISTS, stillMarkedMessage, unwatchlistMessage, type MarkListId } from '../lib/marks';
import { holdTaps, justArrived } from '../lib/router';

/** Every movie on one of the profile's lists, newest first, each with Restore (or Remove, on the watchlist). */
export function MarksScreen({ list: id }: { list: MarkListId }) {
  const list = MARK_LISTS.find((l) => l.id === id)!;
  const { data: status } = useStatus();
  const server = serverName(status?.server);
  const marked = useHidden();
  const qc = useQueryClient();
  const toast = useToast();
  // Movies restored here: off the page at once, and kept off while the list reloads, so a reload that started
  // before a second Restore went through can't bring that movie back for a moment.
  const [gone, setGone] = useState<ReadonlySet<number>>(() => new Set());
  const movies =
    marked.data?.filter((m): m is MarkedMovie => list.kinds.includes(m.kind) && !gone.has(m.movie.id)) ?? [];

  const refresh = () => refreshQuestions(qc);

  const bringBack = (movieId: number) =>
    setGone((g) => {
      const back = new Set(g);
      back.delete(movieId);
      return back;
    });

  // Undo marks the movie again, as it was, which puts it back on the page.
  const undo = (h: MarkedMovie): ToastAction => ({
    kind: 'undo',
    run: () =>
      sendFeedback(h.movie.id, h.kind, { longAgo: h.id != null && h.longAgo })
        .then((r) => {
          bringBack(h.movie.id);
          if (r.server === 'failed') toast({ message: `Undone here, but ${server} couldn't be updated` });
        })
        .catch((err) => toast({ message: errorMessage(err) }))
        .finally(refresh),
  });

  // Like the marks on a pick: say what happened, and offer Undo.
  const unmark = async (h: MarkedMovie, e: MouseEvent<HTMLButtonElement>) => {
    // The next movie moves up under the finger, so a double tap would restore that one too.
    if (justArrived()) return;
    holdTaps();
    passFocusOn(e.currentTarget);
    setGone((g) => new Set(g).add(h.movie.id));
    try {
      if (h.kind === 'later') {
        // As "On watchlist" does on a pick: off the media server's watchlist too, unless it was put there in Plex
        // or Jellyfin while marks don't update the server. Then it's still on that one, with nothing to undo.
        const res = await removeFromWatchlist(h.movie.id);
        const who = [status?.profile?.name ?? ''];
        const kept = res.onWatchlistOf.includes(status?.profile?.id ?? -1);
        // Still on the server's watchlist, so still on this one.
        if (kept) bringBack(h.movie.id);
        toast({
          message: unwatchlistMessage(h.movie.title, res.server, status?.server ?? null, {
            off: kept ? [] : who,
            kept: kept ? who : [],
            together: false,
          }),
          action: kept ? undefined : undo(h),
        });
      } else {
        const res = await restoreMark(h.id);
        if (res.server === 'failed') {
          bringBack(h.movie.id);
          toast({ message: stillMarkedMessage(h.kind, h.movie.title, status?.server ?? null) });
        } else toast({ message: `Restored ${h.movie.title}`, action: undo(h) });
      }
    } catch (err) {
      bringBack(h.movie.id);
      toast({ message: errorMessage(err) });
    }
    refresh();
  };

  return (
    <ListPage list={list} movies={movies} grid="grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-5">
      {(h) => (
        <>
          <Img
            src={sized(h.movie.posterUrl, PICTURE.grid)}
            className="aspect-[2/3] w-full rounded-xl object-cover ring-1 ring-line"
          />
          <span className="mt-2 line-clamp-2 text-sm font-medium">{h.movie.title}</span>
          {h.movie.year && <span className="text-xs text-muted">{h.movie.year}</span>}
          {/* At the foot of the row, so the buttons line up whether a title takes one line or two. */}
          <button
            type="button"
            onClick={(e) => unmark(h, e)}
            aria-label={`${list.action} ${h.movie.title}`}
            className="press-dim mt-auto -ml-2 inline-flex h-11 items-center gap-1.5 self-start rounded-lg px-2 text-sm font-semibold text-muted transition hover:bg-white/5 hover:text-fg"
          >
            <list.ActionIcon className="size-4" aria-hidden />
            {list.action}
          </button>
        </>
      )}
    </ListPage>
  );
}
