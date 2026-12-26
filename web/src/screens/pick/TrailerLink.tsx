import { Clapperboard } from 'lucide-react';
import { LINK } from './layout';

export function TrailerLink({ id }: { id: string | null }) {
  if (!id) return null;
  return (
    <a href={`https://www.youtube.com/watch?v=${id}`} target="_blank" rel="noreferrer" className={LINK}>
      <Clapperboard className="size-4" /> Watch the trailer
    </a>
  );
}
