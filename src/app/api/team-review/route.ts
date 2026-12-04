import { NextResponse } from 'next/server';
import type { TeamReport } from '@/lib/team/analysis';
import type { TeamSet } from '@/lib/team/paste';
import { reviewTeam } from '@/lib/llm/teamReview';
import { llmErrorResponse } from '@/lib/llm/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** A written coach's read of a team, from the report the page already has. */
export async function POST(req: Request) {
  try {
    const { team, report } = (await req.json()) as { team: TeamSet[]; report: TeamReport };
    if (!team?.length || !report) return NextResponse.json({ error: 'Check the team first, then ask for a review.' }, { status: 400 });
    return NextResponse.json({ review: await reviewTeam(team, report) });
  } catch (e) {
    return llmErrorResponse(e);
  }
}
