import { NextResponse } from 'next/server';
import { toLLMError } from './gemini';

/** Turns any LLM failure into a JSON error the pages can show as-is. */
export function llmErrorResponse(e: unknown) {
  const err = toLLMError(e);
  return NextResponse.json({ error: err.message }, { status: err.status });
}
