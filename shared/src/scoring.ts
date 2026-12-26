// Picking movies, by concern: each module below holds one part. This file gathers them, so code that imports from
// './scoring.ts' (or '@curatorr/shared') finds everything in one place.
export * from './clock.ts';
export * from './quality.ts';
export * from './eligibility.ts';
export * from './criteria.ts';
export * from './shelves.ts';
export * from './personal.ts';
export * from './tastePoints.ts';
export * from './ranking.ts';
export * from './facets.ts';
