/**
 * Learnable moves for a species in a format. Champions has no learnset data of its own, so it
 * uses Gen 9 learnsets as the closest approximation.
 */
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import type { VGCFormat } from '../formats';
import { genFor, toID } from '../dex';

const gens = new Generations(Dex as never);
const cache = new Map<string, Promise<string[]>>();

export function learnableMoves(format: VGCFormat, species: string): Promise<string[]> {
  const key = `${format.id}:${toID(species)}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = (async () => {
      const gen = genFor(format);
      // Champions has no learnset data of its own yet; Scarlet/Violet's is the closest match.
      const g = gens.get(9);
      const base = toID(species.replace(/-Mega.*$/, ''));
      try {
        const learnable = await g.learnsets.learnable(base);
        if (!learnable) return [];
        return Object.keys(learnable)
          .map(id => g.moves.get(id)?.name as string | undefined)
          .filter((m): m is string => !!m && !!gen.moves.get(toID(m)))
          .sort();
      } catch {
        return [];
      }
    })();
    cache.set(key, hit);
  }
  return hit;
}
