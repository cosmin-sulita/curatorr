// Finding a Radarr movie among a media server's items, by TMDB id and then IMDb id.

interface Ids {
  tmdbId: number | null;
  imdbId: string | null;
}

/**
 * A media server's items by TMDB and IMDb id, to find the ones for each Radarr movie: an HD and a 4K copy, in
 * libraries of their own, are two items.
 */
export interface IdIndex<T> {
  byTmdb: Map<number, T[]>;
  byImdb: Map<string, T[]>;
}

export function indexByIds<T extends Ids>(items: T[]): IdIndex<T> {
  const byTmdb = new Map<number, T[]>();
  const byImdb = new Map<string, T[]>();
  const add = <K>(map: Map<K, T[]>, key: K, item: T) => {
    const copies = map.get(key);
    if (copies) copies.push(item);
    else map.set(key, [item]);
  };
  for (const item of items) {
    if (item.tmdbId != null) add(byTmdb, item.tmdbId, item);
    if (item.imdbId) add(byImdb, item.imdbId, item);
  }
  return { byTmdb, byImdb };
}

/** Every copy of a movie. */
export function copiesOf<T>(index: IdIndex<T>, m: Ids): T[] {
  return (m.tmdbId != null ? index.byTmdb.get(m.tmdbId) : undefined) ?? (m.imdbId ? index.byImdb.get(m.imdbId) : undefined) ?? [];
}

/** One copy of a movie: the last library's. */
export const findByIds = <T>(index: IdIndex<T>, m: Ids): T | undefined => copiesOf(index, m).at(-1);
