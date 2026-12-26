// "Why isn't this offered?" in words: what keeps a movie out of someone's picks, or where it ranks and what lowers it.
import {
  MAX_RESULTS,
  genreById,
  shelfById,
  type MediaServer,
  type SeenBy,
  type WhyAnswer,
  type WhyLower,
  type WhyReason,
  type WhyResponse,
} from '@curatorr/shared';
import { listNames, plural, serverName } from './format';

/** One reason, with the page of Settings where the device's own profile undoes it. */
export interface WhyLine {
  text: string;
  link?: { to: string; label: string };
}

export interface WhyText {
  /** Whom the answer is for. */
  who: string;
  /** It can come up in their picks. */
  offered: boolean;
  verdict: string;
  lines: WhyLine[];
}

interface Context {
  movie: WhyResponse['movie'];
  /** This device's profile: its answers say "you", and only its own marks can be undone here. */
  me: number | undefined;
  server: MediaServer | null;
  now?: number;
  /** How dates are written; this device's way without one. */
  locale?: string;
}

const NEVER = { to: '/settings/never', label: 'Never' };
const SEEN = { to: '/settings/seen', label: 'Seen it' };
const VERDICTS = { to: '/settings/verdicts', label: 'How was it?' };
const GENRES = { to: '/settings/genres', label: 'Genres' };

/** "1st", "2nd", "3rd", "11th", "43rd". */
export function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

export function whyText(answer: WhyAnswer, context: Context): WhyText {
  const { people, reasons, place } = answer;
  const words = wording(answer, context);
  const who = words.alone ? 'You' : listNames(people.map((p) => p.name));
  if (place) {
    const best = place.best && `Pick ${genreLabel(place.best.genre)} and it's ${ordinal(place.best.at)} of ${place.best.of}.`;
    const lower = place.lower.map((l) => words.lower(l));
    if (!lower.length) {
      lower.push(
        place.at > MAX_RESULTS
          ? 'Nothing lowers it. The ones before it rate higher, or suit you better.'
          : `That's among the ${MAX_RESULTS} a list of picks shows.`,
      );
    }
    return {
      who,
      offered: true,
      verdict: `Can come up: ${ordinal(place.at)} of ${place.of} tonight`,
      lines: [...(best ? [best] : []), ...lower].map((text) => ({ text })),
    };
  }
  const on = reasons.flatMap((r) => (r.kind === 'seen' && r.on ? [shelfLabel(r.on)] : []))[0];
  return {
    who,
    offered: false,
    verdict: on ? `Only on ${on}` : 'Kept out of the picks',
    lines: reasons.flatMap((r) => words.reason(r)),
  };
}

const genreLabel = (id: string) => genreById.get(id)?.label ?? id;
const shelfLabel = (id: string) => shelfById.get(id)?.label ?? id;

/** How an answer's sentences are put: to this device's profile when it's for them alone, else by name. */
function wording({ people }: WhyAnswer, { movie, me, server, now = Date.now(), locale }: Context) {
  const alone = people.length === 1 && people[0]!.id === me;
  const names = (ids: number[]) => listNames(people.filter((p) => ids.includes(p.id)).map((p) => p.name));
  /** "You", or who among them. */
  const subject = (ids: number[]) => (alone ? 'You' : names(ids));
  const have = (ids: number[]) => (alone || ids.length > 1 ? 'have' : 'has');
  const day = (at: number) => {
    const thisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
    return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: thisYear ? undefined : 'numeric' });
  };
  /** Only one person's date says whose it is. */
  const on = (ids: number[], at: number) => (ids.length === 1 ? ` on ${day(at)}` : '');
  const undo = (ids: number[], link: WhyLine['link']) => (me != null && ids.includes(me) ? { link } : {});

  const seenBy = ({ id, watched, at, marked }: SeenBy): WhyLine => {
    const mark = marked == null ? '' : `marked it Seen it on ${day(marked)}`;
    if (!watched) return { text: `${subject([id])} ${mark}.`, ...undo([id], SEEN) };
    const watch = at == null ? `${have([id])} watched it` : `watched it on ${day(at)}`;
    // Without a media server, their answer to "How was it?" is what says they watched it.
    const link = mark ? SEEN : server ? undefined : VERDICTS;
    return { text: `${subject([id])} ${watch}${mark && ` and ${mark}`}.`, ...(link && undo([id], link)) };
  };

  const reason = (r: WhyReason): WhyLine[] => {
    switch (r.kind) {
      case 'never':
        return [{ text: `${subject(r.who)} marked it Never${on(r.who, r.at)}.`, ...undo(r.who, NEVER) }];
      case 'disliked':
        return [{ text: `${subject(r.who)} said it was Not for me${on(r.who, r.at)}.`, ...undo(r.who, VERDICTS) }];
      case 'seen': {
        const lines = r.people.map(seenBy);
        if (r.from != null) lines.push({ text: `It can come back${r.all ? ' on Watch again' : ''} from ${day(r.from)}.` });
        else if (r.on) {
          lines.push({ text: `After ten months it's back on ${shelfLabel(r.on)}, but not in the usual picks.` });
        }
        return lines;
      }
      case 'genre':
        return [{ text: `${subject(r.who)} switched off ${genreLabel(r.genre)}.`, ...undo(r.who, GENRES) }];
      case 'saga':
        return [{ text: `${r.first.title} comes first in its saga.` }];
      case 'limits': {
        const who = alone ? 'you' : names(r.who);
        if (r.limit === 'unread') return [{ text: `Curatorr hasn't read yet what ${who} can open in ${serverName(server)}.` }];
        if (r.limit === 'library') return [{ text: `${subject(r.who)} can't open it in ${serverName(server)}.` }];
        const { certification } = movie;
        return [{ text: certification ? `It's rated ${certification}, over the limit for ${who}.` : `It has no age rating, and there's a limit for ${who}.` }];
      }
      case 'server':
        return [{ text: `${serverName(server)} didn't have it at the last library sync.` }];
    }
  };

  const lower = (l: WhyLower): string => {
    switch (l.kind) {
      case 'skipped': {
        const by = people.length === 1 ? `${subject([people[0]!.id])} passed on it` : 'It was passed on';
        if (l.tonight) return `${by} tonight, so it waits behind the others until 4 am, and ranks lower until ${day(l.until)}.`;
        const often = l.times === 2 ? 'twice' : `${l.times} times`;
        const when = l.times > 1 ? `${often}, last on ${day(l.at)}` : `on ${day(l.at)}`;
        return `${by} ${when}, so it ranks lower until ${day(l.until)}.`;
      }
      case 'shown':
        return `It was shown on ${plural(l.evenings, 'evening')} in the last month, and not played.`;
      case 'seen':
        return `${subject(l.who)} ${have(l.who)} seen it before.`;
      case 'taste':
        return `It's little like what ${alone ? 'you watch' : `${listNames(people.map((p) => p.name))} ${people.length > 1 ? 'watch' : 'watches'}`}.`;
      case 'ratings': {
        // A missing score counts as 50% (quality.ts), which holds a movie down as a poor one does.
        const critics = l.critics == null ? 'no Rotten Tomatoes score' : `${Math.round(l.critics)}% on Rotten Tomatoes`;
        const audience = l.audience ? `${l.audience.score.toFixed(1)} on ${l.audience.site}` : 'no IMDb rating';
        const missing = l.critics == null || !l.audience ? ' What is missing counts as 50%.' : '';
        return `Its ratings are below most others: ${critics} and ${audience}.${missing}`;
      }
    }
  };
  return { alone, reason, lower };
}
