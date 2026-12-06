/**
 * Builds and loads the rule book for a format: what each move, item and ability needs.
 *
 * Built by the refresh job from teams whose full sets are known (open sheets in our replays,
 * Limitless tournament lists):
 *  1. learn rules from the data (inside species, learnNeeds.ts);
 *  2. ask Gemini, once per feature and only for features nothing else covers, using the fixed
 *     vocabulary in needs.ts (cached in `knowledge/ai-tags.json`, never asked twice);
 *  3. check every Gemini tag against the data: agreeing tags count fully, untested ones only
 *     re-rank, contradicted ones are dropped and listed in the report.
 * Your corrections in `needs-overrides.json` beat everything.
 */
import { previousOf, type VGCFormat } from '../formats';
import type { Store } from '../refresh/store';
import { dataStore } from '../refresh/store';
import { readDays } from '../refresh/compact';
import { tournamentTeams } from '../ingest/tournaments';
import { getUsage } from '../usage';
import { generateJSON, llmConfigured, toLLMError } from '../llm/gemini';
import { DEX_RULES, NEEDS, NEED_LABEL, featureKey, makeRuleBook, type FeatureKind, type Need, type NeedRule, type Relation, type RuleBook } from './needs';
import overrides from './needs-overrides.json';
import { checkRule, learnRules, observations, type Verdict } from './learnNeeds';

export interface AiTag { kind: FeatureKind; name: string; relation: Relation | 'none'; tags: Need[]; at: number; model: string }
export interface CheckedRule extends NeedRule { verdict: Verdict; n: number; met: number }

export interface KnowledgeFile {
  format: string;
  built: number;
  teams: { replay: number; tournament: number };
  learned: NeedRule[];
  /** Weak patterns from the data that Gemini calls coincidence: reported, not used. */
  doubted?: NeedRule[];
  ai: CheckedRule[];
  /** Plain lines for a person to read: contradicted and untested AI tags, new learned rules. */
  report: string[];
}

export const knowledgeKey = (formatId: string) => `knowledge/${formatId}.json`;
const AI_TAGS = 'knowledge/ai-tags.json';

const SYSTEM = `You label Pokémon VGC (doubles) moves, items and abilities for a team-building tool for Pokémon Champions (no Terastallization; Mega Evolution exists).
For each feature, say whether it depends on something the rest of the team provides, using ONLY these labels:
${NEEDS.map(n => `- ${n}: ${NEED_LABEL[n]}`).join('\n')}
Relations:
- needs: pointless or far weaker unless the team provides one of the labels (e.g. Perish Song needs trap; Solar Beam needs sun).
- benefits: fine alone, clearly better with one of them (e.g. Thunder benefits from rain).
- clashes: works against one of them (e.g. Choice Scarf clashes with trick-room).
- none: stands on its own. Most features are none; only tag clear, well-known dependencies.`;

const SCHEMA = {
  type: 'object', required: ['labels'],
  properties: {
    labels: {
      type: 'array',
      items: {
        type: 'object', required: ['feature', 'relation', 'tags'],
        properties: {
          feature: { type: 'string', description: 'Exactly as given, e.g. "move:Perish Song".' },
          relation: { type: 'string', enum: ['needs', 'benefits', 'clashes', 'none'] },
          tags: { type: 'array', items: { type: 'string', enum: [...NEEDS] } },
        },
      },
    },
  },
};

const covered = new Set([...DEX_RULES, ...(overrides as { rules: NeedRule[] }).rules].map(r => featureKey(r.kind, r.name)));

/** Asks Gemini about features nothing covers yet. Returns how many were labelled. */
async function tagWithAi(store: Store, features: Array<{ kind: FeatureKind; name: string }>, log: (...a: unknown[]) => void, maxCalls = 3): Promise<number> {
  const cache = JSON.parse((await store.get(AI_TAGS)) ?? '{}') as Record<string, AiTag>;
  const todo = features.filter(f => !covered.has(featureKey(f.kind, f.name)) && !cache[featureKey(f.kind, f.name)]);
  let labelled = 0;
  for (let call = 0; call < maxCalls && todo.length; call++) {
    const batch = todo.splice(0, 60);
    try {
      const { data, model } = await generateJSON<{ labels: Array<{ feature: string; relation: Relation | 'none'; tags: string[] }> }>({
        system: SYSTEM, schema: SCHEMA, temperature: 0.1,
        prompt: `Label each feature:\n${batch.map(f => `${f.kind}:${f.name}`).join('\n')}`,
      });
      const byKey = new Map(batch.map(f => [`${f.kind}:${f.name}`, f]));
      for (const l of data.labels ?? []) {
        const f = byKey.get(l.feature);
        if (!f) continue;
        const tags = (l.tags ?? []).filter((t): t is Need => (NEEDS as readonly string[]).includes(t));
        cache[featureKey(f.kind, f.name)] = { kind: f.kind, name: f.name, relation: tags.length ? l.relation : 'none', tags, at: Date.now(), model };
        labelled++;
      }
    } catch (e) {
      log(`  AI tagging stopped: ${toLLMError(e).message}`);
      break;
    }
  }
  await store.put(AI_TAGS, JSON.stringify(cache));
  return labelled;
}

/** Rebuilds the rule book for a format. */
export async function buildKnowledge(store: Store, format: VGCFormat, opt: { ai?: boolean; log?: (...a: unknown[]) => void } = {}): Promise<KnowledgeFile> {
  const log = opt.log ?? (() => {});
  const replay = (await readDays(store, format.id)).flatMap(d => d.sheetTeams ?? []);
  const tourney = await tournamentTeams(store, format.id);
  const obs = observations([...replay, ...tourney]);
  const learned = learnRules(obs);

  if (opt.ai && llmConfigured()) {
    // Features worth labelling: on real sheets at least 3 times, or common in usage.
    const counts = new Map<string, { kind: FeatureKind; name: string; n: number }>();
    const bump = (kind: FeatureKind, name: string) => { const k = featureKey(kind, name); const c = counts.get(k) ?? { kind, name, n: 0 }; c.n++; counts.set(k, c); };
    for (const o of obs) { for (const m of o.self.moves) bump('move', m); if (o.self.item) bump('item', o.self.item); if (o.self.ability) bump('ability', o.self.ability); }
    const usage = await getUsage(format);
    for (const name of usage?.ranking.slice(0, 80) ?? []) {
      const u = usage!.mons[name];
      for (const [m, p] of u.moves) if (m && p >= 0.1) { bump('move', m); bump('move', m); bump('move', m); }
      for (const [i, p] of u.items) if (i && p >= 0.1) { bump('item', i); bump('item', i); bump('item', i); }
    }
    // Patterns the data found go first, so Gemini can confirm or doubt them.
    const pattern = new Set(learned.map(r => featureKey(r.kind, r.name)));
    const features = [...counts.values()].filter(c => c.n >= 3)
      .sort((a, b) => Number(pattern.has(featureKey(b.kind, b.name))) - Number(pattern.has(featureKey(a.kind, a.name))) || b.n - a.n);
    const n = await tagWithAi(store, features, log);
    if (n) log(`  Gemini labelled ${n} moves, items and abilities`);
  }

  const cache = JSON.parse((await store.get(AI_TAGS)) ?? '{}') as Record<string, AiTag>;
  const ai: CheckedRule[] = Object.values(cache).filter(t => t.relation !== 'none' && t.tags.length).map(t => {
    const r = { kind: t.kind, name: t.name, relation: t.relation as Relation, tags: t.tags };
    const c = checkRule(obs, r);
    return { ...r, source: 'ai' as const, strength: c.verdict === 'agrees' ? 'strong' as const : 'soft' as const, verdict: c.verdict, n: c.n, met: c.met,
      evidence: c.n ? `Gemini's label; on ${c.n} known sets it held ${c.met} times.` : "Gemini's label; not seen on known sets yet." };
  });

  // Each side checks the other: a weak pattern in the data is only used if Gemini doesn't call
  // that feature self-contained or tie it to something else. Strong patterns stand on their own.
  const doubted: NeedRule[] = [];
  // When both agree (same relation and need), a weak pattern becomes strong.
  const kept: NeedRule[] = [];
  for (const r of learned) {
    if (covered.has(featureKey(r.kind, r.name))) continue; // mechanics or your overrides already say
    const t = cache[featureKey(r.kind, r.name)];
    const agree = !!t && t.relation === r.relation && r.tags.some(x => t.tags.includes(x));
    if (r.strength === 'strong' || !t) kept.push(r);
    else if (agree) kept.push({ ...r, strength: 'strong', evidence: `${r.evidence} Gemini agrees.` });
    else doubted.push(r);
  }

  const line = (r: NeedRule) => `${r.kind} ${r.name} ${r.relation} ${r.tags.map(t => NEED_LABEL[t]).join(' or ')}`;
  const report = [
    ...ai.filter(r => r.verdict === 'contradicts').map(r => `Ignored (data disagrees): ${line(r)}. ${r.evidence}`),
    ...ai.filter(r => r.verdict === 'untested').map(r => `Untested (only re-ranks): ${line(r)}. ${r.evidence}`),
    ...kept.map(r => `Learned (${r.strength}): ${line(r)}. ${r.evidence}`),
    ...doubted.map(r => `Not used (Gemini calls it coincidence): ${line(r)}. ${r.evidence}`),
  ];
  const file: KnowledgeFile = { format: format.id, built: Date.now(), teams: { replay: replay.length, tournament: tourney.length }, learned: kept, doubted, ai, report };
  await store.put(knowledgeKey(format.id), JSON.stringify(file, null, 1));
  return file;
}

const cache = new Map<string, { stamp: number; book: RuleBook }>();
/** Below this many teams, a regulation also uses the previous one's learned rules. */
const CARRY_OVER_TEAMS = 200;

/** The rule book for a format: mechanics + overrides + learned + checked AI tags. */
export async function loadRuleBook(format: VGCFormat): Promise<RuleBook> {
  const store = dataStore();
  const stamp = await store.mtime(knowledgeKey(format.id));
  const hit = cache.get(format.id);
  if (hit && hit.stamp === stamp) return hit.book;
  let extra: NeedRule[] = [];
  const text = stamp ? await store.get(knowledgeKey(format.id)) : null;
  const k = text ? (JSON.parse(text) as KnowledgeFile) : null;
  if (k) extra = [...k.learned, ...k.ai.filter(r => r.verdict !== 'contradicts')];
  // A new regulation with few teams keeps the previous one's learned rules for features it
  // hasn't learned anything about yet; its own rules win wherever they exist.
  const prev = previousOf(format);
  if (prev && (k?.teams.replay ?? 0) + (k?.teams.tournament ?? 0) < CARRY_OVER_TEAMS) {
    const ptext = await store.get(knowledgeKey(prev.id));
    if (ptext) {
      const pk = JSON.parse(ptext) as KnowledgeFile;
      const own = new Set(extra.map(r => `${r.kind}|${r.name}`));
      extra.push(...pk.learned.filter(r => !own.has(`${r.kind}|${r.name}`)).map(r => ({ ...r, evidence: `${r.evidence ?? ''}${r.evidence ? ' ' : ''}(from ${prev.short})` })));
    }
  }
  const book = makeRuleBook(extra);
  cache.set(format.id, { stamp, book });
  return book;
}
