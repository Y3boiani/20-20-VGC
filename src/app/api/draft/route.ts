import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { genFor } from '@/lib/dex';
import { suggest } from '@/lib/team/draft';
import { chooseSets } from '@/lib/team/sets';
import { loadRuleBook } from '@/lib/knowledge/ruleBook';

export const runtime = 'nodejs';

/** Guided draft: who to add next and why. With fill: true, also sets for the picks, chosen to fit each other. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { format?: string; picks?: string[]; fill?: boolean };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    const picks = (body.picks ?? []).filter(Boolean).slice(0, 6);
    const usage = await getUsage(format);
    const gen = genFor(format);
    const { summary, suggestions } = suggest(gen, usage, picks);
    return NextResponse.json({ summary, suggestions, ...(body.fill ? chooseSets(gen, usage, picks, { book: await loadRuleBook(format) }) : {}) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
