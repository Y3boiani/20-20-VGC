'use client';
import { useEffect, useState } from 'react';

export interface AiStatus { configured: boolean; help: string | null }

/** Whether Gemini is set up on the server; null while checking. */
export function useAiStatus(): AiStatus | null {
  const [status, setStatus] = useState<AiStatus | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/llm').then(r => r.json()).then(j => { if (live) setStatus(j); }).catch(() => { if (live) setStatus({ configured: false, help: null }); });
    return () => { live = false; };
  }, []);
  return status;
}
