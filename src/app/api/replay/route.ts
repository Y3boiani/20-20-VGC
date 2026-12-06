import { NextResponse } from 'next/server';
import { loadReplay } from '@/lib/replay/fetch';
import { parseReplay } from '@/lib/replay/parser';
import { describeFormatId, FORMATS, resolveFormat } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { analyzeBattle } from '@/lib/engine/analyze';
import { importTeam } from '@/lib/team/paste';
import type { FullSet, SideID } from '@/lib/replay/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { input: string; teams?: Partial<Record<SideID, string>>; closedSheets?: boolean };
    const raw = await loadReplay(body.input ?? '');
    const parsed = parseReplay(raw);
    if (!parsed.turns.length) throw new Error('This replay has no turns to analyse.');
    const gameType = /\|gametype\|(\w+)/.exec(raw.log)?.[1];
    if (gameType && gameType !== 'doubles') throw new Error(`This is a ${gameType} battle — the analyzer is built for VGC doubles.`);
    const format = resolveFormat(parsed.formatId);
    if (!format) {
      throw new Error(`This replay is from ${describeFormatId(parsed.formatId)}. The analyser now supports Pokémon Champions VGC only (${FORMATS.map(f => f.short).join(', ')}), since older formats aren't played competitively any more.`);
    }
    const usage = await getUsage(format);
    const teams: Partial<Record<SideID, FullSet[]>> = {};
    for (const side of ['p1', 'p2'] as SideID[]) {
      const paste = body.teams?.[side];
      if (paste?.trim()) teams[side] = importTeam(paste).map(s => ({ ...s, species: s.species, moves: s.moves }));
    }
    const analysis = analyzeBattle(parsed, format, usage, { teams, closedSheets: !!body.closedSheets });
    return NextResponse.json({
      analysis,
      replay: {
        id: parsed.id, formatId: format.id, preview: parsed.preview, leads: parsed.leads,
        // Each player's own four (they always know what they brought); used for their bench.
        team: Object.fromEntries((['p1', 'p2'] as SideID[]).map(side => [side,
          parsed.brought[side].map(key => ({ key, species: parsed.ownSets[side][key]?.species ?? key.split(':').slice(1).join(':'), item: parsed.ownSets[side][key]?.item || undefined }))])),
        turns: parsed.turns.map(t => ({ turn: t.turn, log: t.log, before: t.before, after: t.after, actions: t.actions })),
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
