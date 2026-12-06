/**
 * Date-split check of set choice: train on earlier known teams (open sheets + tournament lists),
 * test on later ones. Compares the team-aware chooser with "four most common moves".
 *
 *   npm run eval-sets                 split at the 70th percentile day
 *   npm run eval-sets -- --split 2026-12-01
 */
import { CURRENT_FORMAT } from '../src/lib/formats';
import { genFor } from '../src/lib/dex';
import { dataStore } from '../src/lib/refresh/store';
import { readDays } from '../src/lib/refresh/compact';
import { tournamentTeams } from '../src/lib/ingest/tournaments';
import { evaluateSets } from '../src/lib/knowledge/evalSets';
import type { AiTag } from '../src/lib/knowledge/ruleBook';

async function main() {
  const store = dataStore();
  const f = CURRENT_FORMAT;
  const teams = [...(await readDays(store, f.id)).flatMap(d => d.sheetTeams ?? []), ...(await tournamentTeams(store, f.id))];
  if (teams.length < 20) { console.log(`Only ${teams.length} known teams; run npm run refresh first.`); return; }
  const days = teams.map(t => t.day).sort();
  const i = process.argv.indexOf('--split');
  const split = i >= 0 ? process.argv[i + 1] : days[Math.floor(days.length * 0.7)];
  const tags = JSON.parse((await store.get('knowledge/ai-tags.json')) ?? '{}') as Record<string, AiTag>;
  const ai = Object.values(tags).filter(t => t.relation !== 'none' && t.tags.length).map(t => ({ kind: t.kind, name: t.name, relation: t.relation as 'needs' | 'benefits' | 'clashes', tags: t.tags }));
  const r = evaluateSets(genFor(f), teams, split, ai);
  console.log(`${f.name}: trained on ${r.train} teams before ${split}, tested on ${r.test} after.`);
  console.log('                 move recall   item   ability   nonsense');
  for (const [name, s] of [['top-4 baseline', r.baseline], ['team-aware', r.chooser]] as const) {
    console.log(`${name.padEnd(16)} ${String(s.moveRecall).padStart(8)}%  ${String(s.item).padStart(5)}%  ${String(s.ability).padStart(6)}%  ${String(s.nonsense).padStart(7)}%`);
  }
  console.log('Nonsense: sets with a move or item that breaks a strong rule on that team (judged with all data).');
}
main().catch(e => { console.error(e); process.exit(1); });
