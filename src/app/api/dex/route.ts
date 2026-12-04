import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { genFor, toID } from '@/lib/dex';
import { learnableMoves } from '@/lib/team/learnset';
import { megaStones } from '@/lib/team/draft';

export const runtime = 'nodejs';

/** Species/items/natures for a format; with ?species= also that species' learnable moves. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const format = getFormat(url.searchParams.get('format') ?? '') ?? CURRENT_FORMAT;
  const gen = genFor(format);
  const species = url.searchParams.get('species');
  if (species) {
    const sp = gen.species.get(toID(species));
    let moves = await learnableMoves(format, species);
    if (!moves.length) moves = [...gen.moves].filter(m => m.category !== undefined).map(m => m.name);
    return NextResponse.json({
      species: sp ? { name: sp.name, types: sp.types, baseStats: sp.baseStats, abilities: Object.values(sp.abilities ?? {}) } : null,
      moves: moves.filter(m => gen.moves.get(toID(m))).sort(),
    });
  }
  return NextResponse.json({
    species: [...gen.species].map(s => s.name).sort(),
    items: [...gen.items].map(i => i.name).sort(),
    natures: [...gen.natures].map(n => n.name).sort(),
    /** Mega Stone → the species that can use it. */
    stones: Object.fromEntries(megaStones(gen)),
  });
}
