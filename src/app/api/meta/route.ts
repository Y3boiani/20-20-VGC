import { NextResponse } from 'next/server';
import { CURRENT_FORMAT, getFormat } from '@/lib/formats';
import { buildMeta } from '@/lib/meta';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** The meta snapshot for a format: usage ranking with trends, sets, speed tiers and cores. */
export async function GET(req: Request) {
  const format = getFormat(new URL(req.url).searchParams.get('format') ?? '') ?? CURRENT_FORMAT;
  try {
    const meta = await buildMeta(format);
    if (!meta) return NextResponse.json({ error: `No usage stats are published for ${format.name} yet.` }, { status: 404 });
    return NextResponse.json(meta);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
