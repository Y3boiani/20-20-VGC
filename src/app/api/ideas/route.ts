import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { getUsage } from '@/lib/usage';
import { suggestTeams } from '@/lib/llm/teamIdeas';
import { llmErrorResponse } from '@/lib/llm/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** Team ideas for a format, drafted by Gemini from usage stats and checked for legality. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { format?: string; brief?: string; core?: string[]; count?: number };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    const usage = await getUsage(format);
    if (!usage) return NextResponse.json({ error: `There are no usage stats for ${format.name}, so team ideas aren't available for it.` }, { status: 404 });
    const { ideas, model } = await suggestTeams(format, usage, body);
    return NextResponse.json({ ideas, model, usageSource: usage.source });
  } catch (e) {
    return llmErrorResponse(e);
  }
}
