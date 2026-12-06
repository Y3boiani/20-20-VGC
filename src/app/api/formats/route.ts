import { NextResponse } from 'next/server';
import { CURRENT_FORMAT, FORMATS } from '@/lib/formats';
import { registryReady } from '@/lib/registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The live list of regulations (built-in plus any the refresh job found), newest first. */
export async function GET() {
  await registryReady();
  return NextResponse.json({ formats: FORMATS, current: CURRENT_FORMAT.id });
}
