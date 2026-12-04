import { NextResponse } from 'next/server';
import { generateCommentary } from '@/lib/llm/commentary';
import { llmErrorResponse } from '@/lib/llm/route';
import type { GameAnalysis } from '@/lib/engine/analyze';
import type { SideID } from '@/lib/replay/types';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const { analysis, side } = (await req.json()) as { analysis: GameAnalysis; side: SideID };
    return NextResponse.json({ commentary: await generateCommentary(analysis, side) });
  } catch (e) {
    return llmErrorResponse(e);
  }
}
