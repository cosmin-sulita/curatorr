import { describe, expect, it } from 'vitest';
import { MAX_SAGA_PARTS, sagaState } from './sagas.ts';
import { movieMaker } from './testing.ts';

const movie = movieMaker({ runtime: 120, genres: ['Adventure'], ratings: { rt: 80 }, posterUrl: null, fanartUrl: null });
const part = (sagaId: number, part: number, parts: number) =>
  movie({ title: `Saga ${sagaId} part ${part}`, year: 2000 + part, saga: { id: sagaId, title: `Saga ${sagaId}`, part, parts } });

describe('sagaState', () => {
  it('holds back a sequel until the previous part is watched, pointing at the first unwatched part', () => {
    const [p1, p2, p3] = [part(1, 1, 3), part(1, 2, 3), part(1, 3, 3)];
    const state = sagaState([p3, p1, p2], new Set());
    expect(state.blockedBy.get(p2!.id)).toBe(p1);
    expect(state.blockedBy.get(p3!.id)).toBe(p1);
    expect(state.blockedBy.has(p1!.id)).toBe(false);
    expect([...state.starters]).toEqual([p1!.id]);
    expect(state.owned.get(1)!.map((m) => m.id)).toEqual([p1!.id, p2!.id, p3!.id]);
  });

  it('lets the next part through once the previous one is watched', () => {
    const [p1, p2, p3] = [part(2, 1, 3), part(2, 2, 3), part(2, 3, 3)];
    const state = sagaState([p1!, p2!, p3!], new Set([p1!.id]));
    expect([...state.next]).toEqual([p2!.id]);
    expect(state.blockedBy.get(p3!.id)).toBe(p2); // part 2 is now the first unwatched
    expect(state.starters.size).toBe(0); // already started
  });

  it("doesn't push the part after one that wasn't for them, nor hold it back", () => {
    const [p1, p2, p3] = [part(7, 1, 3), part(7, 2, 3), part(7, 3, 3)];
    const afterFirst = sagaState([p1!, p2!, p3!], new Set([p1!.id]), new Set([p1!.id]));
    expect([afterFirst.next.size, afterFirst.blockedBy.has(p2!.id)]).toEqual([0, false]);
    // They went on, and liked the second one better.
    const afterSecond = sagaState([p1!, p2!, p3!], new Set([p1!.id, p2!.id]), new Set([p1!.id]));
    expect([...afterSecond.next]).toEqual([p3!.id]);
  });

  it('lets parts only some of a group have seen come back in order, without holding back the others', () => {
    const [p1, p2, p3, p4] = [part(8, 1, 4), part(8, 2, 4), part(8, 3, 4), part(8, 4, 4)];
    const parts = [p1!, p2!, p3!, p4!];
    const state = sagaState(parts, new Set(), new Set(), new Set([p1!.id, p2!.id]));
    // Part 3 is the first that's new to everyone, and part 2 waits for part 1.
    expect([...state.blockedBy]).toEqual([
      [p2!.id, p1],
      [p4!.id, p3],
    ]);
    expect([...state.starters]).toEqual([p1!.id]);
    // Everyone has seen part 1 since: both ways of going on are open.
    const later = sagaState(parts, new Set([p1!.id]), new Set(), new Set([p2!.id]));
    expect([...later.next]).toEqual([p2!.id, p3!.id]);
  });

  it('only counts owned parts: a missing part 1 does not hold back part 2', () => {
    const [p2, p3] = [part(3, 2, 3), part(3, 3, 3)];
    const state = sagaState([p2!, p3!], new Set());
    expect(state.blockedBy.has(p2!.id)).toBe(false);
    expect(state.blockedBy.get(p3!.id)).toBe(p2);
    expect([...state.starters]).toEqual([p2!.id]);
  });

  it('treats big franchises as standalone films', () => {
    const bond = [part(4, 1, MAX_SAGA_PARTS + 15), part(4, 2, MAX_SAGA_PARTS + 15)];
    const state = sagaState(bond, new Set());
    expect(state.blockedBy.size).toBe(0);
    expect(state.starters.size).toBe(0);
  });

  it('needs two owned parts to offer starting a saga', () => {
    expect(sagaState([part(5, 1, 3)], new Set()).starters.size).toBe(0);
  });

  it('has nothing to say once every part is watched', () => {
    const parts = [part(6, 1, 2), part(6, 2, 2)];
    const state = sagaState(parts, new Set(parts.map((m) => m.id)));
    expect([state.blockedBy.size, state.next.size, state.starters.size]).toEqual([0, 0, 0]);
  });
});
