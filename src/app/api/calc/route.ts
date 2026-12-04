import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { damage, Field, genFor, makePokemon } from '@/lib/dex';
import { toSpec, usageSpec } from '@/lib/team/analysis';
import { findUsage } from '@/lib/team/draft';
import type { TeamSet } from '@/lib/team/paste';

export const runtime = 'nodejs';

/** Quick damage calc: one of your sets against a meta Pokémon on its most common set, both ways. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { format?: string; set?: TeamSet; foe?: string };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    if (!body.set?.species || !body.foe) throw new Error('Pick a Pokémon and an opponent.');
    const usage = await getUsage(format);
    const gen = genFor(format);
    const u = findUsage(usage, body.foe);
    if (!u) throw new Error(`No usage data for ${body.foe}.`);
    const mineSpec = toSpec({ ...body.set, moves: body.set.moves.filter(Boolean) }, gen, format);
    const foeSpec = usageSpec(u, format, gen);
    const mine = makePokemon(gen, mineSpec);
    const foe = makePokemon(gen, foeSpec);
    if (!mine || !foe) throw new Error('That Pokémon is not in the Champions data.');
    const field = new Field({ gameType: 'Doubles' });
    const row = (a: typeof mine, d: typeof foe, moves: string[]) => moves.map(move => {
      const r = damage(gen, a, d, move, { field });
      return r && r.maxPct > 0 ? { move, min: Math.round(r.minPct), max: Math.round(r.maxPct), ko: r.koChance } : { move, min: 0, max: 0, ko: 0 };
    }).sort((x, y) => y.max - x.max);
    return NextResponse.json({
      you: { species: mineSpec.species, spe: mine.rawStats.spe },
      foe: { species: foeSpec.species, spe: foe.rawStats.spe, set: `${foeSpec.item || 'no item'} · ${foeSpec.ability} · ${foeSpec.nature}` },
      out: row(mine, foe, mineSpec.moves ?? []),
      in: row(foe, mine, foeSpec.moves ?? []),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
