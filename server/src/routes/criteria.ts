// What picks are asked for by, as it comes in the address: the wizard's answers, a shortcut, or a movie to resemble.
import {
  LENGTH_LIMITS,
  NO_PREFERENCE,
  genreById,
  moodById,
  shelfById,
  themeById,
  timeById,
} from '@curatorr/shared';
import { z } from 'zod';

/** An answer to one question: one Curatorr offers, or none. "No preference" counts as none. */
const answer = (known: ReadonlyMap<string, unknown>, what: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v && v !== NO_PREFERENCE ? v : null))
    .refine((v) => v === null || known.has(v), `unknown ${what}`);

/** A shortcut from the first question: one Curatorr knows, or none. */
const shelf = z
  .string()
  .optional()
  .refine((v) => !v || shelfById.has(v), 'unknown shortcut')
  .transform((v) => v || null);

export const criteriaSchema = z.object({
  genre: answer(genreById, 'genre'),
  theme: answer(themeById, 'theme'),
  mood: answer(moodById, 'mood'),
  time: answer(timeById, 'time'),
  shelf,
});

/** The answers a pick goes by, and what was wrong with the picks before: too long, too heavy or too old. */
export const picksSchema = criteriaSchema.extend({
  under: answer(new Map(LENGTH_LIMITS.map((t) => [t.id, t])), 'length'),
  heavy: z.literal('no').optional(),
  from: z.coerce.number().int().min(1900).max(2100).optional(),
});

/** "Something like…": the movie the picks should resemble. */
export const likeSchema = z.object({ like: z.coerce.number().int().positive().optional() });
