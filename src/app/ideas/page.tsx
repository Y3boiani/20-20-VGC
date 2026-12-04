import { redirect } from 'next/navigation';

/** Team ideas now live in the guided draft at /build; keep old links (and their ?core=) working. */
export default async function IdeasPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const k of ['format', 'core']) { const v = sp[k]; if (typeof v === 'string' && v) q.set(k, v); }
  redirect(`/build${q.size ? `?${q}` : ''}`);
}
