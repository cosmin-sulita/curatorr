import type { DecidingResponse, Pick } from '@curatorr/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parse, type RouteModule } from '../context.ts';
import { HttpError } from '../http.ts';
import { dealtMovies, decide, decidingFor, decisionFor, startDeciding } from '../services/deciding.ts';
import { requireGroup, requireProfile } from '../session.ts';
import { likeSchema, picksSchema } from './criteria.ts';

const movieId = z.number().int();

const actionSchema = z.discriminatedUnion('do', [
  z.object({ do: z.enum(['join', 'start', 'finish', 'more', 'reopen', 'watch', 'unwatch', 'cancel']) }),
  z.object({ do: z.literal('swipe'), movieId, like: z.boolean() }),
  z.object({ do: z.enum(['unswipe', 'choose']), movieId }),
]);

/**
 * "Decide from every phone" (services/deciding.ts). The phone that started watching together deals the movies; everyone
 * else joins from a phone on their own profile, which finds out by asking every few seconds.
 */
export const decidingRoutes: RouteModule = (app, { store }) => {
  /** What the device's profile was picked for, by its id: to anyone else it isn't there. */
  const mine = (req: FastifyRequest) => {
    const row = requireProfile(req, store);
    const { id } = parse(z.object({ id: z.string() }), req.params);
    const decision = decisionFor(store, row.id);
    if (decision?.id !== id) throw new HttpError(404, "That's over");
    return { row, decision };
  };

  const answer = (profileId: number): DecidingResponse => {
    const decision = decisionFor(store, profileId);
    return { deciding: decision && decidingFor(store, decision, profileId) };
  };

  app.get('/api/deciding', async (req): Promise<DecidingResponse> => answer(requireProfile(req, store).id));

  /** Deals the picks at the same address to everyone watching together. */
  app.post('/api/deciding', async (req): Promise<DecidingResponse> => {
    if (!store.get('setupComplete')) throw new HttpError(409, 'Setup is not complete', { needSetup: true });
    const group = requireGroup(req, store);
    if (group.length < 2) throw new HttpError(400, 'Start watching together first');
    const { like } = parse(likeSchema, req.query);
    await startDeciding(store, group, { criteria: parse(picksSchema, req.query), likedId: like });
    return answer(group[0]!.id);
  });

  app.get('/api/deciding/:id/movies', async (req): Promise<Pick[]> => {
    const { row, decision } = mine(req);
    return dealtMovies(store, decision, row.id);
  });

  app.post('/api/deciding/:id', async (req): Promise<DecidingResponse> => {
    const { row, decision } = mine(req);
    await decide(store, decision, row, parse(actionSchema, req.body), req.log);
    return answer(row.id);
  });
};
