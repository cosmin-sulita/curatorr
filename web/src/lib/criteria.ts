// The wizard's answers as they live in the address: every answer is in the URL, so the phone's back gesture steps
// back through the questions. So is what was wrong with the picks before, so Back leads to those.
import {
  NO_PREFERENCE,
  STEP_ORDER,
  timeById,
  type Criteria,
  type PickLimits,
  type WizardStep,
  type WrongReason,
} from '@curatorr/shared';
import { withQuery } from './url';

/** "Surprise me": no answers, straight to a pick. */
export const SURPRISE_URL = withQuery('/pick', Object.fromEntries(STEP_ORDER.map((s) => [s, NO_PREFERENCE])));

export const isStep = (s: string | undefined): s is WizardStep => STEP_ORDER.includes(s as WizardStep);

export function criteriaFrom(search: URLSearchParams): Criteria {
  return {
    genre: search.get('genre'),
    theme: search.get('theme'),
    mood: search.get('mood'),
    time: search.get('time'),
    shelf: search.get('shelf'),
    under: search.get('under'),
    heavy: search.get('heavy') === 'no' ? 'no' : null,
    from: Number(search.get('from')) || null,
  };
}

/** The same picks without what's wrong with them, on top of what was wrong before. */
export const limitedUrl = (search: URLSearchParams, limits: PickLimits) =>
  withQuery('/pick', { ...Object.fromEntries(search), ...limits });

/** What the picks were limited to, for the line over the title: "up to 2h15", "nothing heavy", "from 2000 on". */
export function limitLabels({ under, heavy, from }: PickLimits): string[] {
  const length = timeById.get(under ?? '')?.description?.toLowerCase();
  return [length, heavy && 'nothing heavy', from && `from ${from} on`].filter((label) => typeof label === 'string');
}

export const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const WRONG_LABELS: Record<WrongReason['id'], string> = { long: 'Too long', heavy: 'Too heavy', old: 'Too old' };

/** A reason under "What's wrong with these?", and what the next picks will be. */
export const wrongCopy = ({ id, limits }: WrongReason) => ({
  label: WRONG_LABELS[id],
  effect: id === 'heavy' ? 'Nothing dark or sad' : capitalised(limitLabels(limits).join(', ')),
});

/** Answers given before `step`; later answers are dropped when going back. */
export function answersBefore(step: WizardStep, c: Criteria): Criteria {
  const out: Criteria = {};
  for (const s of STEP_ORDER) {
    if (s === step) break;
    out[s] = c[s] ?? null;
  }
  return out;
}

export function nextUrl(step: WizardStep, c: Criteria, value: string) {
  const answers = { ...answersBefore(step, c), [step]: value };
  const index = STEP_ORDER.indexOf(step);
  const next = STEP_ORDER[index + 1];
  return withQuery(next ? `/ask/${next}` : '/pick', answers);
}
