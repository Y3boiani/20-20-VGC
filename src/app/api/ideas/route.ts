import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage, readReplayStats } from '@/lib/usage';
import { suggestTeams } from '@/lib/llm/teamIdeas';
import type { RawPlan } from '@/lib/team/plan';
import { llmErrorResponse } from '@/lib/llm/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** Whole teams built by the app (beam search over the draft scorer); Gemini, when available, explains them. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { format?: string; brief?: string; core?: string[]; count?: number; plan?: RawPlan };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    const usage = await getUsage(format);
    if (!usage) return NextResponse.json({ error: `There are no usage stats for ${format.name}, so team ideas aren't available for it.` }, { status: 404 });
    const replays = await readReplayStats(format);
    const { ideas, model, aiNote } = await suggestTeams(format, usage, body, replays?.teamList);
    return NextResponse.json({ ideas, model, aiNote, usageSource: usage.source });
  } catch (e) {
    return llmErrorResponse(e);
  }
}
