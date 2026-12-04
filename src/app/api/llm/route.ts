import { NextResponse } from 'next/server';
import { FALLBACK_MODEL, KEY_HELP, PRIMARY_MODEL, llmConfigured } from '@/lib/llm/gemini';

export const runtime = 'nodejs';

/** Lets pages say up front whether the AI features are switched on. */
export async function GET() {
  const configured = llmConfigured();
  return NextResponse.json({ configured, models: [PRIMARY_MODEL, FALLBACK_MODEL], help: configured ? null : KEY_HELP });
}
