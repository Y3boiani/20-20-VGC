/**
 * How well do chosen sets match what players actually brought? Train on earlier teams, test on
 * later ones (a date split, so nothing from the future leaks in), and compare the team-aware
 * chooser with the plain "four most common moves" baseline.
 */
import type { Generation } from '../dex';
import type { SheetTeam } from '../ingest/replayStats';
import type { UsageData, UsageMon } from '../usage';
import { chooseSets } from '../team/sets';
import { fitOf, makeRuleBook, type FeatureKind, type NeedRule, type RuleBook, type SetLike } from './needs';
import { checkRule, learnRules, observations } from './learnNeeds';

/** Usage-style data built only from known sets (so training never sees the test period). */
export function usageFromSheets(teams: SheetTeam[]): UsageData {
  const tally = new Map<string, { n: number; moves: Map<string, number>; items: Map<string, number>; abilities: Map<string, number> }>();
  const bump = (m: Map<string, number>, k?: string) => { if (k) m.set(k, (m.get(k) ?? 0) + 1); };
  for (const t of teams) for (const s of t.sets) {
    const e = tally.get(s.species) ?? { n: 0, moves: new Map(), items: new Map(), abilities: new Map() };
    e.n++;
    s.moves.forEach(m => bump(e.moves, m));
    bump(e.items, s.item);
    bump(e.abilities, s.ability);
    tally.set(s.species, e);
  }
  const dist = (m: Map<string, number>, n: number) => [...m].map(([k, v]) => [k, v / n] as [string, number]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const mons: Record<string, UsageMon> = {};
  for (const [name, e] of tally) {
    mons[name] = { name, usage: e.n / Math.max(1, teams.length), moves: dist(e.moves, e.n), items: dist(e.items, e.n), abilities: dist(e.abilities, e.n), spreads: [], teammates: [] };
  }
  const ranking = Object.keys(mons).sort((a, b) => mons[b].usage - mons[a].usage);
  return { format: 'eval', source: 'known sets', battles: teams.length, mons, ranking };
}

/** The plain baseline: each Pokémon's four most common moves, its top item (Item Clause in team order), top ability. */
export function baselineSets(usage: UsageData, names: string[]): SetLike[] {
  const taken = new Set<string>();
  return names.map(species => {
    const u = usage.mons[species];
    const item = u?.items.map(([i]) => i).find(i => !taken.has(i));
    if (item) taken.add(item);
    return { species, item, ability: u?.abilities[0]?.[0], moves: (u?.moves ?? []).slice(0, 4).map(([m]) => m) };
  });
}

export interface EvalScore { sets: number; moveRecall: number; item: number; ability: number; nonsense: number }

/** A set is "nonsense" if one of its moves or its item breaks a strong rule on that team. */
export function isNonsense(book: RuleBook, team: SetLike[], s: SetLike): boolean {
  const parts: Array<[FeatureKind, string | undefined]> = [...s.moves.map(m => ['move', m] as [FeatureKind, string]), ['item', s.item]];
  return parts.some(([k, n]) => n && fitOf(book, k, n, team).strong);
}

export function score(pred: SetLike[][], actual: SheetTeam[], judge: RuleBook): EvalScore {
  let sets = 0, recall = 0, item = 0, ability = 0, nonsense = 0;
  pred.forEach((team, t) => team.forEach((p, i) => {
    const a = actual[t].sets[i];
    if (!a.moves.length) return;
    sets++;
    recall += p.moves.filter(m => a.moves.includes(m)).length / a.moves.length;
    item += Number(!!a.item && p.item === a.item);
    ability += Number(!!a.ability && p.ability === a.ability);
    nonsense += Number(isNonsense(judge, team, p));
  }));
  const r = (x: number) => (sets ? Math.round((1000 * x) / sets) / 10 : 0);
  return { sets, moveRecall: r(recall), item: r(item), ability: r(ability), nonsense: r(nonsense) };
}

/** Train on teams before `split`, test on teams from it on. `aiRules` are Gemini labels (not fitted to data). */
export function evaluateSets(gen: Generation, teams: SheetTeam[], split: string, aiRules: Array<Pick<NeedRule, 'kind' | 'name' | 'relation' | 'tags'>> = []) {
  const train = teams.filter(t => t.day < split);
  const test = teams.filter(t => t.day >= split && t.sets.length >= 4);
  const usage = usageFromSheets(train);
  const trainObs = observations(train);
  const checked = (obs: ReturnType<typeof observations>) => aiRules.flatMap(r => {
    const c = checkRule(obs, r);
    return c.verdict === 'contradicts' ? [] : [{ ...r, source: 'ai' as const, strength: c.verdict === 'agrees' ? 'strong' as const : 'soft' as const }];
  });
  const book = makeRuleBook([...learnRules(trainObs), ...checked(trainObs)]);
  // The judge sees all the data; only its strong rules count.
  const allObs = observations(teams);
  const judge = makeRuleBook([...learnRules(allObs), ...checked(allObs)]);

  const names = test.map(t => t.sets.map(s => s.species));
  const base = names.map(n => baselineSets(usage, n));
  const chosen = names.map(n => chooseSets(gen, usage, n, { book }).team.map(s => ({ species: s.species, item: s.item, ability: s.ability, moves: s.moves })));
  return { train: train.length, test: test.length, baseline: score(base, test, judge), chooser: score(chosen, test, judge) };
}
