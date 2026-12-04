import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { genFor, toID } from '@/lib/dex';
import { usageSpec } from '@/lib/team/analysis';

export const runtime = 'nodejs';

/** Most-used Pokémon with their most common set, for the builder and the meta page. */
export async function GET(req: Request) {
  const format = getFormat(new URL(req.url).searchParams.get('format') ?? '') ?? CURRENT_FORMAT;
  const usage = await getUsage(format);
  if (!usage) return NextResponse.json({ source: null, mons: [] });
  const gen = genFor(format);
  const mons = usage.ranking.slice(0, 150).map(name => {
    const u = usage.mons[name];
    const spec = usageSpec(u, format, gen);
    return {
      name, usage: u.usage, types: gen.species.get(toID(name))?.types ?? [],
      set: { ...spec, species: name },
      items: u.items.slice(0, 6), abilities: u.abilities, moves: u.moves.slice(0, 12),
      spreads: u.spreads.slice(0, 4), teammates: u.teammates.slice(0, 8),
    };
  });
  return NextResponse.json({ source: usage.source, battles: usage.battles, mons });
}
