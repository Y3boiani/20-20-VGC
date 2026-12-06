import { NextResponse } from 'next/server';
import { getFormat, CURRENT_FORMAT } from '@/lib/formats';
import { readBrief } from '@/lib/llm/briefPlan';
import { checkPlan, type RawPlan } from '@/lib/team/plan';
import { llmErrorResponse } from '@/lib/llm/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * { brief } → the plan read from it (Gemini, else the app's own reader), checked against the dex.
 * { plan } → the same plan checked again (after the player edits it).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { format?: string; brief?: string; plan?: RawPlan };
    const format = getFormat(body.format ?? '') ?? CURRENT_FORMAT;
    if (body.plan) return NextResponse.json({ plan: await checkPlan(format, body.plan), by: 'app' });
    return NextResponse.json(await readBrief(format, body.brief ?? ''));
  } catch (e) {
    return llmErrorResponse(e);
  }
}
