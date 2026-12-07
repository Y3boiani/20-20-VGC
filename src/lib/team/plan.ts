/**
 * Team plans: check one against the dex, read one from a brief without AI, and turn spread goals
 * into Stat Points.
 *
 * Whatever the plan's source (Gemini, the text reader below, or the player's own edits), it goes
 * through `checkPlan` before the builder sees it: unknown species and moves, moves the Pokémon
 * can't learn, stones on the wrong Pokémon and Item Clause clashes are dropped, each with a
 * plain-language note so nothing disappears silently.
 */
import { MAX_SP, MAX_SP_TOTAL, type VGCFormat } from '../formats';
import { genFor, makePokemon, toID, type Generation, type StatID } from '../dex';
import type { UsageData } from '../usage';
import type { TeamSet } from './paste';
import { learnableMoves } from './learnset';
import { baseOf, findUsage, megaStones } from './draft';
import { megaFormeFor } from '../engine/belief';
import { ARCHETYPE_LABEL, type ArchetypeId } from '../knowledge/archetypes';
import { SPREAD_GOALS, SPREAD_GOAL_LABEL, type PlanMon, type RawPlan, type SpreadGoal, type TeamPlan } from './planTypes';

export * from './planTypes';

const isGoal = (g: string): g is SpreadGoal => (SPREAD_GOALS as readonly string[]).includes(g);

/** "Mega Staraptor", "Staraptor-Mega", "mega staraptor x" → species and whether it Mega Evolves. */
function resolveSpecies(gen: Generation, raw: string, mega?: boolean, forme?: string): { name: string; base: string; mega: boolean; suffix?: string } | null {
  let s = raw.trim();
  let wantsMega = !!mega;
  const pre = /^mega\s+(.+?)(?:\s+([XYZ]))?$/i.exec(s);
  if (pre) { wantsMega = true; s = pre[2] ? `${pre[1]}-Mega-${pre[2].toUpperCase()}` : `${pre[1]}-Mega`; }
  const sp = gen.species.get(toID(s));
  if (!sp) return null;
  const isMegaForme = /-Mega(-[XYZ])?$/.test(sp.name);
  const base = baseOf(sp.name);
  // "Charizard" + forme Y → Charizard-Mega-Y, but only if that forme exists (Staraptor has no Y).
  const asked = forme && /^[XYZ]$/i.test(forme) && gen.species.get(toID(`${base}-Mega-${forme}`)) ? forme.toUpperCase() : undefined;
  const suffix = /-Mega-([XYZ])$/.exec(sp.name)?.[1] ?? asked;
  return { name: sp.name, base, mega: wantsMega || isMegaForme || !!asked, suffix };
}

/** Check a plan against the dex and learnsets. Never throws: problems become notes. */
export async function checkPlan(format: VGCFormat, raw: RawPlan): Promise<TeamPlan> {
  const gen = genFor(format);
  const stones = megaStones(gen);
  const notes: string[] = [];
  const mons: PlanMon[] = [];

  for (const r of (raw.mons ?? []).slice(0, 8)) {
    if (!r?.species?.trim()) continue;
    const sp = resolveSpecies(gen, r.species, r.mega, r.megaForme);
    if (!sp) { notes.push(`Couldn't find a Pokémon called "${r.species}", so it was left out.`); continue; }
    if (mons.some(m => baseOf(m.species) === sp.base)) continue;
    if (mons.length >= 6) { notes.push(`${sp.base} was left out: a team has six Pokémon.`); continue; }

    // Item first: a Mega Stone decides the forme.
    let item: string | undefined;
    const rawItem = r.item?.trim() ? gen.items.get(toID(r.item))?.name : undefined;
    if (r.item?.trim() && !rawItem) notes.push(`${sp.base}: no item called "${r.item}"; left it to the builder.`);
    let name = sp.base;
    if (rawItem && stones.has(rawItem)) {
      if (stones.get(rawItem) !== sp.base) notes.push(`${rawItem} doesn't work on ${sp.base}, so it was dropped.`);
      else { item = rawItem; name = megaFormeFor(gen, sp.base, rawItem) ?? sp.base; }
    } else if (rawItem) item = rawItem;
    if (sp.mega && !item) {
      const own = [...stones].filter(([, b]) => b === sp.base).map(([i]) => i);
      const stone = own.find(i => (sp.suffix ? i.endsWith(` ${sp.suffix}`) : true));
      const forme = stone ? megaFormeFor(gen, sp.base, stone) : null;
      if (stone && forme) { item = stone; name = forme; } else notes.push(`${sp.base} has no Mega Evolution in Champions, so it plays as plain ${sp.base}.`);
    } else if (sp.mega && item && name === sp.base) {
      notes.push(`${sp.base} holds ${item}, so it can't Mega Evolve.`);
    }

    // Moves: real, learnable, at most four.
    const learnable = await learnableMoves(format, sp.base);
    const moves: string[] = [];
    for (const m of r.moves ?? []) {
      const md = gen.moves.get(toID(m));
      if (!md) { notes.push(`${sp.base}: no move called "${m}".`); continue; }
      if (learnable.length && !learnable.includes(md.name)) { notes.push(`${sp.base} can't learn ${md.name}, so it was dropped.`); continue; }
      if (moves.includes(md.name)) continue;
      if (moves.length >= 4) { notes.push(`${sp.base}: only four moves fit, so ${md.name} was dropped.`); continue; }
      moves.push(md.name);
    }

    // Ability: one the base species has. A Mega's ability comes with the forme.
    let ability: string | undefined;
    if (r.ability?.trim()) {
      const ab = gen.abilities.get(toID(r.ability))?.name;
      const legal = Object.values(gen.species.get(toID(sp.base))?.abilities ?? {}) as string[];
      const megaAb = name !== sp.base ? (Object.values(gen.species.get(toID(name))?.abilities ?? {})[0] as string | undefined) : undefined;
      if (ab && legal.includes(ab)) ability = ab;
      else if (!(ab && ab === megaAb)) notes.push(`${sp.base} can't have ${r.ability}${legal.length ? ` (it can have ${legal.join(' or ')})` : ''}.`);
    }

    // Spread goals: known ones, without contradictions.
    const spread: SpreadGoal[] = [];
    for (const g of r.spread ?? []) {
      if (!isGoal(g) || spread.includes(g)) continue;
      if ((g === 'max-speed' && spread.includes('min-speed')) || (g === 'min-speed' && spread.includes('max-speed'))) {
        notes.push(`${sp.base}: can't be both max and min Speed; kept ${SPREAD_GOAL_LABEL[spread.includes('max-speed') ? 'max-speed' : 'min-speed']}.`);
        continue;
      }
      spread.push(g);
    }
    let outspeed: string | undefined;
    if (r.outspeed?.trim()) {
      const t = resolveSpecies(gen, r.outspeed);
      if (t) outspeed = t.mega && !/-Mega/.test(t.name) ? `${t.name}-Mega` : t.name;
      else notes.push(`${sp.base}: couldn't find "${r.outspeed}" to outspeed.`);
      if (outspeed && spread.includes('min-speed')) { notes.push(`${sp.base}: min Speed and outspeeding ${outspeed} don't go together; kept min Speed.`); outspeed = undefined; }
    }

    mons.push({ species: name, ...(item ? { item } : {}), ...(ability ? { ability } : {}), moves, spread, ...(outspeed ? { outspeed } : {}), ...(r.main ? { main: true } : {}) });
  }

  // Item Clause between plan Pokémon.
  const held = new Set<string>();
  for (const m of mons) {
    if (!m.item) continue;
    if (held.has(m.item)) { notes.push(`Only one Pokémon may hold ${m.item}; ${baseOf(m.species)} will get another item.`); delete m.item; }
    else held.add(m.item);
  }
  const megas = mons.filter(m => /-Mega/.test(m.species)).length;
  if (megas > 2) notes.push(`${megas} Megas: only one can Mega Evolve per game, so most teams carry at most two stones.`);

  // One main Pokémon: the one marked, else the first.
  const mainAt = Math.max(0, mons.findIndex(m => m.main));
  mons.forEach((m, i) => { if (i === mainAt) m.main = true; else delete m.main; });

  const avoid: string[] = [];
  for (const a of raw.avoid ?? []) {
    const sp = a?.trim() ? resolveSpecies(gen, a) : null;
    if (!sp) continue;
    if (mons.some(m => baseOf(m.species) === sp.base)) { notes.push(`${sp.base} is both wanted and avoided; kept it on the team.`); continue; }
    if (!avoid.includes(sp.base)) avoid.push(sp.base);
  }

  const style = raw.style && raw.style in ARCHETYPE_LABEL ? (raw.style as ArchetypeId) : undefined;
  return { mons, avoid, ...(style ? { style } : {}), summary: (raw.summary ?? '').trim().slice(0, 300), notes };
}

// --- Reading a brief without AI ---------------------------------------------------------------

/** Move names that are also everyday words, so a brief's "round" or "rest" isn't read as a move. */
const COMMON_WORDS = new Set(['round', 'rest', 'return', 'block', 'wish', 'bind', 'spite', 'attract', 'swift', 'present', 'fling', 'snore',
  'pound', 'cut', 'strength', 'flash', 'teleport', 'transform', 'recycle', 'growth', 'charge', 'counter', 'detect', 'endure', 'trick',
  'switcheroo', 'dig', 'fly', 'bounce', 'surf', 'tackle', 'scratch', 'stomp', 'slam', 'struggle', 'hail', 'sandstorm', 'protect', 'thief', 'torment',
  'disable', 'taunt', 'focus energy', 'facade', 'payback', 'revenge', 'retaliate', 'covet', 'feint', 'magnitude', 'roar', 'agility', 'rage']);

const GOAL_WORDS: Array<[RegExp, SpreadGoal]> = [
  [/\b(max(imum)?|full)\s+speed\b|\bfast(est)?\b/i, 'max-speed'], [/\b(min(imum)?|zero)\s+speed\b|\bslow(est)?\b/i, 'min-speed'],
  [/\b(max(imum)?|full)\s+(attack|atk|sp\.?\s*atk|special attack|damage)\b/i, 'max-attack'],
  [/\bphysical(ly)?\s+bulk(y)?\b/i, 'physical-bulk'], [/\bspecial(ly)?\s+bulk(y)?\b/i, 'special-bulk'], [/\bbulk(y)?\b/i, 'bulk'],
];

const STYLE_WORDS: Array<[RegExp, ArchetypeId]> = [
  [/\b(trick ?room|tr)\b/i, 'trick-room'], [/\btail ?wind\b/i, 'tailwind'], [/\b(sun|drought)\b/i, 'sun'],
  [/\b(rain|drizzle)\b/i, 'rain'], [/\bsand\b/i, 'sand'], [/\b(snow|hail)\b/i, 'snow'],
  [/\bpsychic terrain\b/i, 'psychic-terrain'], [/\belectric terrain\b/i, 'electric-terrain'], [/\bgrassy terrain\b/i, 'grassy-terrain'],
  [/\bcommander\b/i, 'commander'], [/\bperish\b/i, 'perish'], [/\b(balance|balanced|goodstuffs?)\b/i, 'balance'],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Hit { at: number; end: number; text: string }
function findAll(text: string, names: string[]): Array<Hit & { name: string }> {
  const out: Array<Hit & { name: string }> = [];
  const taken: Array<[number, number]> = [];
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<![\\w-])${escape(name).replace(/\\-|\s+/g, '[\\s-]?')}(?![\\w-])`, 'gi');
    for (const m of text.matchAll(re)) {
      const at = m.index!, end = at + m[0].length;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      taken.push([at, end]);
      out.push({ at, end, text: m[0], name });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * A plan read from the brief's words alone: Pokémon and move names, "Mega X", spread words near a
 * Pokémon, a style, and "no X" / "avoid X". Each move goes to the nearest Pokémon named before it
 * that can learn it. Rough, but the player sees and edits the result before anything is built.
 */
export async function planFromText(format: VGCFormat, brief: string): Promise<RawPlan> {
  const gen = genFor(format);
  const speciesNames = [...gen.species].map(s => s.name).filter(n => n.length >= 3 && !/-(Gmax|Totem)/.test(n));
  const monHits = findAll(brief, speciesNames).map(h => {
    const before = brief.slice(Math.max(0, h.at - 8), h.at);
    const mega = /\bmega\s*$/i.test(before) || /-Mega/.test(h.name);
    const avoided = /\b(no|not|avoid|without|except|hate)\s+(mega\s+)?$/i.test(brief.slice(Math.max(0, h.at - 14), h.at));
    return { ...h, mega, avoided };
  });
  const moveNames = [...gen.moves].map(m => m.name).filter(n => n.length >= 4 && !COMMON_WORDS.has(n.toLowerCase()));
  const moveHits = findAll(brief, moveNames).filter(h => !monHits.some(m => h.at < m.end && h.end > m.at));

  // One entry per species; every mention of it counts as a place its moves and goals can follow.
  type Mon = { at: number[]; species: string; mega: boolean; moves: string[]; spread: string[]; learn: string[] };
  const mons: Mon[] = [];
  for (const h of monHits.filter(x => !x.avoided)) {
    const same = mons.find(m => baseOf(m.species) === baseOf(h.name));
    if (same) { same.at.push(h.at); same.mega ||= h.mega; continue; }
    mons.push({ at: [h.at], species: h.name, mega: h.mega, moves: [], spread: [], learn: await learnableMoves(format, baseOf(h.name)) });
  }
  /** Mentions before a position, nearest first. */
  const namedBefore = (pos: number) => mons.flatMap(m => m.at.filter(a => a < pos).map(a => ({ m, a }))).sort((x, y) => y.a - x.a).map(x => x.m);
  for (const mv of moveHits) {
    const owner = namedBefore(mv.at).find(m => m.learn.includes(mv.name)) ?? mons.find(m => m.learn.includes(mv.name));
    if (owner && !owner.moves.includes(mv.name)) owner.moves.push(mv.name);
  }
  // Spread words belong to the Pokémon named just before them (else the first one).
  for (const [re, goal] of GOAL_WORDS) {
    for (const g of brief.matchAll(new RegExp(re.source, 'gi'))) {
      const owner = namedBefore(g.index!)[0] ?? mons[0];
      if (!owner) continue;
      if (goal === 'bulk' && owner.spread.some(s => s.endsWith('bulk'))) continue;
      if (!owner.spread.includes(goal)) owner.spread.push(goal);
    }
  }
  const outspeed = /\bout\s?speeds?\s+(?:a\s+|an\s+|the\s+)?((?:mega\s+)?[\w-]+(?:\s[\w-]+)?)/i.exec(brief)?.[1];
  const style = STYLE_WORDS.find(([re]) => re.test(brief))?.[1];
  return {
    mons: mons.map((m, i) => ({
      species: m.species, mega: m.mega, moves: m.moves, spread: m.spread,
      ...(outspeed && i === 0 ? { outspeed } : {}),
    })),
    avoid: monHits.filter(h => h.avoided).map(h => h.name),
    ...(style ? { style } : {}),
    summary: '',
  };
}

// --- Spread goals → Stat Points ---------------------------------------------------------------

/** Physical attacker? From the set's moves, else its better attacking stat. */
export function physical(gen: Generation, s: Pick<TeamSet, 'species' | 'moves'>): boolean {
  let phys = 0, spec = 0;
  for (const m of s.moves) {
    const md = gen.moves.get(toID(m));
    if (md?.category === 'Physical') phys++;
    if (md?.category === 'Special') spec++;
  }
  if (phys !== spec) return phys > spec;
  const sp = gen.species.get(toID(s.species));
  return (sp?.baseStats.atk ?? 0) >= (sp?.baseStats.spa ?? 0);
}

function natureFor(gen: Generation, plus: StatID, minus: StatID): string {
  for (const n of gen.natures) {
    const x = n as unknown as { name: string; plus?: StatID; minus?: StatID };
    if (x.plus === plus && x.minus === minus) return x.name;
  }
  return 'Hardy';
}

const speedOf = (gen: Generation, species: string, nature: string, spe: number, item?: string) =>
  makePokemon(gen, { species, nature, evs: { spe }, item })?.stats.spe ?? 0;

/** The fastest Speed among a Pokémon's common spreads (else its max Speed). */
export function fastestCommon(gen: Generation, usage: UsageData | null, species: string): { speed: number; how: string } {
  const u = findUsage(usage, species);
  const spreads = (u?.spreads ?? []).filter(s => s.p >= 0.05);
  let best = { speed: 0, how: '' };
  for (const s of spreads) {
    const v = speedOf(gen, u!.name, s.nature, s.evs[5]);
    if (v > best.speed) best = { speed: v, how: `${s.nature}, ${s.evs[5]} Speed` };
  }
  if (!best.speed) {
    const sp = gen.species.get(toID(species));
    const plus = (sp?.baseStats.atk ?? 0) >= (sp?.baseStats.spa ?? 0) ? 'Jolly' : 'Timid';
    best = { speed: speedOf(gen, species, plus, MAX_SP), how: `${plus}, max Speed` };
  }
  return best;
}

/**
 * Stat Points and a nature for a set's spread goals. Speed is settled first (max, min, or just
 * enough to outspeed a target), then a maxed attacking stat, then bulk; what's left goes to the
 * attacking stat, else HP. Within 32 per stat and 66 in all. Changes `set` and returns a note.
 */
export function applySpreadGoals(gen: Generation, usage: UsageData | null, set: TeamSet, speciesForme: string, goals: SpreadGoal[], outspeed?: string): string | null {
  if (!goals.length && !outspeed) return null;
  const phys = physical(gen, set);
  const atk: StatID = phys ? 'atk' : 'spa';
  const unused: StatID = phys ? 'spa' : 'atk';
  const evs: Partial<Record<StatID, number>> = {};
  let left = MAX_SP_TOTAL;
  const put = (k: StatID, v: number) => { const add = Math.max(0, Math.min(v, MAX_SP - (evs[k] ?? 0), left)); if (add) { evs[k] = (evs[k] ?? 0) + add; left -= add; } };
  let plus: StatID = atk;
  let minus: StatID = unused;
  const extra: string[] = [];

  if (!goals.includes('min-speed') && !goals.includes('max-speed') && !outspeed) {
    // No Speed goal: keep the Speed the set already had.
    put('spe', set.evs.spe ?? 0);
    const had = gen.natures.get(toID(set.nature ?? '')) as { plus?: StatID } | undefined;
    if (had?.plus === 'spe') plus = 'spe';
  } else if (goals.includes('min-speed')) {
    minus = 'spe';
  } else if (outspeed) {
    const target = fastestCommon(gen, usage, outspeed);
    const neutral = natureFor(gen, atk, unused);
    const fast = natureFor(gen, 'spe', unused);
    const need = (nature: string) => { for (let v = 0; v <= MAX_SP; v++) if (speedOf(gen, speciesForme, nature, v, set.item) > target.speed) return v; return -1; };
    const n0 = goals.includes('max-speed') ? -1 : need(neutral);
    const n1 = need(fast);
    if (n0 >= 0) { put('spe', n0); extra.push(`${speedOf(gen, speciesForme, neutral, n0, set.item)} Speed beats ${outspeed}'s ${target.speed} (${target.how})`); }
    else if (n1 >= 0) {
      plus = 'spe';
      const v = goals.includes('max-speed') ? MAX_SP : n1;
      put('spe', v);
      extra.push(`${speedOf(gen, speciesForme, fast, v, set.item)} Speed beats ${outspeed}'s ${target.speed} (${target.how})`);
    } else {
      plus = 'spe'; put('spe', MAX_SP);
      extra.push(`even max Speed (${speedOf(gen, speciesForme, fast, MAX_SP, set.item)}) can't outspeed ${outspeed}'s ${target.speed}; consider Tailwind or Trick Room`);
    }
  } else if (goals.includes('max-speed')) {
    plus = 'spe'; put('spe', MAX_SP);
  }

  if (goals.includes('max-attack')) put(atk, MAX_SP);
  const bulkGoal = goals.find(g => g.endsWith('bulk'));
  if (bulkGoal) {
    put('hp', MAX_SP);
    if (bulkGoal === 'physical-bulk') put('def', MAX_SP);
    else if (bulkGoal === 'special-bulk') put('spd', MAX_SP);
    else { const half = Math.ceil(left / 2); put('def', half); put('spd', left); }
  }
  // Whatever is left: attacking stat for attackers, else HP, then the defences.
  const attacker = set.moves.some(m => { const md = gen.moves.get(toID(m)); return md && md.category !== 'Status'; });
  if (attacker) put(atk, left);
  put('hp', left); put('def', left); put('spd', left);

  set.nature = natureFor(gen, plus, minus === plus ? unused : minus);
  set.evs = Object.fromEntries(Object.entries(evs).filter(([, v]) => v)) as TeamSet['evs'];
  const shown = (['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as StatID[]).filter(k => set.evs[k]).map(k => `${set.evs[k]} ${STAT_SHORT[k]}`).join(' / ');
  const goalText = goals.map(g => SPREAD_GOAL_LABEL[g].toLowerCase()).join(', ');
  return `${set.species}: spread built for ${[goalText, outspeed ? `outspeeding ${outspeed}` : ''].filter(Boolean).join(' and ')} (${set.nature}, ${shown})${extra.length ? `; ${extra.join('; ')}` : ''}.`;
}

const STAT_SHORT: Record<StatID, string> = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
