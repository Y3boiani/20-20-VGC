import { replayIdFromInput, type RawReplay } from './parser';

/** Loads a replay from a Showdown URL / id, or accepts a pasted battle log. */
export async function loadReplay(input: string): Promise<RawReplay> {
  const trimmed = input.trim();
  if (trimmed.includes('|turn|') || trimmed.includes('|player|')) {
    const tier = /\|tier\|(.*)/.exec(trimmed)?.[1] ?? '';
    const formatid = tier.toLowerCase().replace(/\[|\]/g, '').replace(/[^a-z0-9]/g, '');
    return { id: `pasted-${Date.now()}`, format: tier, formatid, log: trimmed };
  }
  const id = replayIdFromInput(trimmed);
  if (!id) throw new Error('Paste a replay.pokemonshowdown.com link, a replay id, or a battle log.');
  const res = await fetch(`https://replay.pokemonshowdown.com/${id}.json`, { headers: { 'User-Agent': 'vgc-analyzer' } });
  if (res.status === 404) throw new Error(`Replay ${id} was not found (private replays need the full link including the password suffix).`);
  if (!res.ok) throw new Error(`Showdown returned ${res.status} for replay ${id}.`);
  const j = (await res.json()) as RawReplay;
  return j;
}
