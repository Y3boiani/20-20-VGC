import { toID } from '../dex';
import type { UsageData, UsageMon } from '../usage';

/** Finds usage for a species, tolerating forme suffixes ("Urshifu-Rapid-Strike", Mega formes). */
export function usageForPure(data: UsageData | null, species: string): UsageMon | undefined {
  if (!data) return undefined;
  if (data.mons[species]) return data.mons[species];
  const id = toID(species);
  const hit = Object.values(data.mons).find(m => toID(m.name) === id);
  if (hit) return hit;
  // Mega formes are recorded under the Mega name in Champions but under the base species elsewhere.
  const base = species.replace(/-Mega(-[XYZ])?$/, '');
  if (base !== species) return usageForPure(data, base);
  // Champions stats file Mega users under their Mega name only: pick the most used Mega forme.
  const megas = Object.values(data.mons).filter(m => toID(m.name).startsWith(`${id}mega`));
  if (megas.length) return megas.sort((a, b) => b.usage - a.usage)[0];
  return undefined;
}
