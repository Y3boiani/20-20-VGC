import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { importTeam, type TeamSet } from '@/lib/team/paste';
import { analyzeTeam } from '@/lib/team/analysis';
import { loadRuleBook } from '@/lib/knowledge/ruleBook';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { paste?: string; team?: TeamSet[]; format?: string };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    const team = body.team ?? importTeam(body.paste ?? '');
    if (!team.length) throw new Error('Paste a team in Showdown format first.');
    const usage = await getUsage(format);
    return NextResponse.json({ report: analyzeTeam(team, format, usage, await loadRuleBook(format)), team, usageSource: usage?.source ?? null });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
