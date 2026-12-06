/**
 * Synergy catalogue: mechanic-level reasons two (or more) Pokémon work together, each with a
 * one-line "why" in plain words. "Lightning Rod Sceptile + Rotom's Discharge" is a combo because
 * Discharge hits the whole field, Sceptile is immune to it and gains Sp. Atk, and Rotom gets a free
 * spread move. Pure rules over sets + the dex, so they are instant, testable and need no AI.
 *
 * "Often paired" (co-usage lift from ladder stats) is kept separate in `oftenPaired`: it says what
 * players do, while combos say why it works.
 */
import { Dex } from '@pkmn/dex';
import { ABILITY_IMMUNITY, effectiveness, toID, type Generation, type TypeName } from '../dex';
import type { UsageData } from '../usage';

/** The parts of a set the rules look at. */
export interface SynergyMon {
  species: string;
  ability?: string;
  moves: string[];
  item?: string;
}

export type ComboKind =
  | 'commander' | 'absorb' | 'redirect-cover' | 'weather' | 'terrain' | 'trick-room' | 'tailwind'
  | 'support' | 'helping-hand' | 'perish' | 'beat-up' | 'stat-flip' | 'type-cover';

export interface Combo {
  kind: ComboKind;
  /** Who does it, enabler first. */
  members: string[];
  /** Short title, e.g. "Lightning Rod + Discharge". */
  title: string;
  /** One plain sentence on why it works. */
  why: string;
  /** 3 = defines the team, 2 = a real plan, 1 = a nice bonus. */
  strength: 1 | 2 | 3;
}

const ABSORB_BONUS: Record<string, string> = {
  'Lightning Rod': 'gains Sp. Atk', 'Storm Drain': 'gains Sp. Atk', 'Motor Drive': 'gains Speed', 'Sap Sipper': 'gains Attack',
  'Volt Absorb': 'heals', 'Water Absorb': 'heals', 'Dry Skin': 'heals', 'Earth Eater': 'heals',
  'Flash Fire': 'powers up its Fire moves', 'Well-Baked Body': 'gains two stages of Defense', Levitate: 'takes nothing',
};
const REDIRECTORS: Record<string, TypeName> = { 'Lightning Rod': 'Electric', 'Storm Drain': 'Water' };

type Weather = 'Sun' | 'Rain' | 'Sand' | 'Snow';
type Terrain = 'Electric Terrain' | 'Psychic Terrain' | 'Grassy Terrain' | 'Misty Terrain';
const WEATHER_SETTER: Record<string, Weather> = {
  Drought: 'Sun', 'Orichalcum Pulse': 'Sun', Drizzle: 'Rain', 'Sand Stream': 'Sand', 'Snow Warning': 'Snow',
  'Sunny Day': 'Sun', 'Rain Dance': 'Rain', Sandstorm: 'Sand', Snowscape: 'Snow',
};
const TERRAIN_SETTER: Record<string, Terrain> = {
  'Electric Surge': 'Electric Terrain', 'Hadron Engine': 'Electric Terrain', 'Psychic Surge': 'Psychic Terrain',
  'Grassy Surge': 'Grassy Terrain', 'Misty Surge': 'Misty Terrain',
  'Electric Terrain': 'Electric Terrain', 'Psychic Terrain': 'Psychic Terrain', 'Grassy Terrain': 'Grassy Terrain', 'Misty Terrain': 'Misty Terrain',
};
/** What each weather or terrain does for a partner with this ability or move. */
const WEATHER_USERS: Record<Weather, Record<string, string>> = {
  Sun: {
    Chlorophyll: 'doubles its Speed', 'Solar Power': 'boosts its Sp. Atk', Protosynthesis: 'boosts its best stat', 'Flower Gift': 'boosts the team',
    Harvest: 'recycles its Berry', 'Solar Beam': 'fires Solar Beam without charging', 'Solar Blade': 'fires Solar Blade without charging',
    'Weather Ball': 'gets a 100-power Fire Weather Ball',
  },
  Rain: {
    'Swift Swim': 'doubles its Speed', 'Rain Dish': 'heals each turn', 'Dry Skin': 'heals each turn', Thunder: 'never misses Thunder',
    Hurricane: 'never misses Hurricane', 'Weather Ball': 'gets a 100-power Water Weather Ball', 'Electro Shot': 'fires Electro Shot without charging',
  },
  Sand: { 'Sand Rush': 'doubles its Speed', 'Sand Force': 'hits harder', 'Sand Veil': 'dodges more', 'Weather Ball': 'gets a Rock Weather Ball' },
  Snow: { 'Slush Rush': 'doubles its Speed', 'Ice Body': 'heals each turn', 'Snow Cloak': 'dodges more', Blizzard: 'never misses Blizzard', 'Aurora Veil': 'can set Aurora Veil' },
};
const TERRAIN_USERS: Record<Terrain, Record<string, string>> = {
  'Electric Terrain': { 'Surge Surfer': 'doubles its Speed', 'Quark Drive': 'boosts its best stat', 'Rising Voltage': 'gets a 140-power Rising Voltage' },
  'Psychic Terrain': { 'Expanding Force': 'turns Expanding Force into a strong spread move' },
  'Grassy Terrain': { 'Grassy Glide': 'gets priority Grassy Glide', 'Grass Pelt': 'gains Defense' },
  'Misty Terrain': { 'Misty Explosion': 'gets a stronger Misty Explosion' },
};
/** Type the weather or terrain powers up by half. */
const FIELD_TYPE: Partial<Record<Weather | Terrain, TypeName>> = {
  Sun: 'Fire', Rain: 'Water', 'Electric Terrain': 'Electric', 'Psychic Terrain': 'Psychic', 'Grassy Terrain': 'Grass',
};

const SETUP = new Set(['Swords Dance', 'Nasty Plot', 'Dragon Dance', 'Calm Mind', 'Bulk Up', 'Quiver Dance', 'Belly Drum', 'Shell Smash',
  'Trick Room', 'Tailwind', 'Coil', 'Shift Gear', 'Victory Dance', 'Tidy Up', 'Geomancy', 'Agility']);
const TRAPPERS = new Set(['Shadow Tag', 'Arena Trap']);

const attacks = (gen: Generation, m: SynergyMon) =>
  m.moves.map(x => gen.moves.get(toID(x))).filter(md => md && md.category !== 'Status' && (md.basePower ?? 0) > 0);

function typesOf(gen: Generation, species: string): TypeName[] {
  return (gen.species.get(toID(species))?.types ?? []) as TypeName[];
}
function baseSpe(gen: Generation, species: string): number {
  return gen.species.get(toID(species))?.baseStats.spe ?? 0;
}
/** Damage multiplier of an attacking type into a member, counting immunity abilities. */
function into(gen: Generation, t: TypeName, m: SynergyMon): number {
  if (ABILITY_IMMUNITY[m.ability ?? ''] === t) return 0;
  return effectiveness(gen, t, typesOf(gen, m.species));
}
const has = (m: SynergyMon, x: string) => m.ability === x || m.moves.includes(x);

// --- Stat changes, from the game data: which moves raise or lower whose stats.

type Boosts = Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'accuracy' | 'evasion', number>>;
const BOOST_NAME: Record<string, string> = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'accuracy', evasion: 'evasiveness' };
/** Targets a status move can be aimed at an ally with in doubles. */
const ALLY_TARGETS = new Set(['normal', 'any', 'adjacentAlly', 'adjacentAllyOrSelf', 'allies', 'allySide']);

/** A status move's stat changes on the target it can aim at a partner (Tickle: Attack and Defense −1). */
function targetBoosts(move: string): Boosts | null {
  const md = Dex.moves.get(move);
  if (!md?.exists || md.category !== 'Status' || !md.boosts || !ALLY_TARGETS.has(md.target)) return null;
  return md.boosts as Boosts;
}
/** An attack's drops on its user (Close Combat: Defense and Sp. Def −1). */
function selfDrops(move: string): Boosts | null {
  const md = Dex.moves.get(move);
  const b = (md?.exists && md.category !== 'Status' ? md.self?.boosts : null) as Boosts | null | undefined;
  return b && Object.values(b).some(v => (v ?? 0) < 0) ? b : null;
}
/** "+1 Attack and +1 Defense": the changes as they land after Contrary (flip) or Simple (double). */
function describeBoosts(b: Boosts, k: number): string {
  return list(Object.entries(b).filter(([, v]) => v).map(([s, v]) => `${v! * k > 0 ? '+' : ''}${v! * k} ${BOOST_NAME[s] ?? s}`));
}
/** The ability that actually plays: a Mega forme's own, or the Mega's when holding its stone. */
function abilityIn(gen: Generation, m: SynergyMon): string | undefined {
  const sp = gen.species.get(toID(m.species));
  if (sp && /-Mega(-[XYZ])?$/.test(sp.name)) return Object.values(sp.abilities ?? {})[0] as string | undefined;
  if (m.item && /ite( [XYZ])?$/.test(m.item) && m.item !== 'Eviolite') {
    const suffix = /ite ([XYZ])$/.exec(m.item)?.[1];
    const mega = gen.species.get(toID(`${m.species}-Mega${suffix ? `-${suffix}` : ''}`));
    if (mega) return Object.values(mega.abilities ?? {})[0] as string | undefined;
  }
  return m.ability;
}
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Weather or terrain abilities on the team that would overwrite each other. */
export function fieldClashes(team: SynergyMon[]): string | null {
  for (const table of [WEATHER_SETTER, TERRAIN_SETTER] as Array<Record<string, string>>) {
    const setters = team.filter(m => m.ability && table[m.ability]);
    const kinds = [...new Set(setters.map(m => table[m.ability!]))];
    if (kinds.length > 1) {
      return `${list(setters.map(m => `${m.species}'s ${table[m.ability!]}`))} overwrite each other; whichever comes in last wins, so bring them in different games or lead with the one you need.`;
    }
  }
  return null;
}

/** Every combo found among the members, strongest first, without duplicates. */
export function findCombos(gen: Generation, team: SynergyMon[]): Combo[] {
  const out: Combo[] = [];
  const mons = team.filter(m => m.species);

  // --- Commander: the one combo that is a whole team on its own.
  const tatsu = mons.find(m => toID(m.species).startsWith('tatsugiri'));
  const dozo = mons.find(m => toID(m.species) === 'dondozo');
  if (tatsu && dozo) {
    out.push({ kind: 'commander', members: [tatsu.species, dozo.species], title: 'Commander', strength: 3,
      why: 'Tatsugiri jumps into Dondozo and raises all of its stats by two stages; Dondozo can\'t be switched out, so lead them together.' });
  }

  for (const a of mons) {
    for (const b of mons) {
      if (a === b) continue;

      // --- An ally's move that hits the whole field, which this Pokémon ignores or feeds on.
      for (const md of attacks(gen, b)) {
        if (md!.target !== 'allAdjacent') continue;
        const t = md!.type as TypeName;
        const absorbs = ABILITY_IMMUNITY[a.ability ?? ''] === t;
        const telepathy = a.ability === 'Telepathy';
        const immuneByType = !absorbs && effectiveness(gen, t, typesOf(gen, a.species)) === 0;
        if (!absorbs && !telepathy && !immuneByType) continue;
        const how = absorbs ? `${a.species}'s ${a.ability} ${ABSORB_BONUS[a.ability!] ?? 'blocks it'}`
          : telepathy ? `${a.species}'s Telepathy dodges an ally's attacks`
          : `${a.species} is immune as a ${typesOf(gen, a.species).join('/')} type`;
        out.push({
          kind: 'absorb', members: [a.species, b.species], strength: absorbs && ABSORB_BONUS[a.ability!] !== 'takes nothing' ? 3 : 2,
          title: absorbs || telepathy ? `${a.ability} + ${md!.name}` : `${a.species} is immune to ${md!.name}`,
          why: `${md!.name} hits everyone on the field, but ${how}, so ${b.species} can fire it freely.`,
        });
      }

      // --- Redirection that soaks attacks the partner is weak to.
      const rt = REDIRECTORS[a.ability ?? ''];
      if (rt && into(gen, rt, b) > 1) {
        out.push({ kind: 'redirect-cover', members: [a.species, b.species], strength: 2, title: `${a.ability} guards ${b.species}`,
          why: `${a.ability} pulls the foe's single-target ${rt} moves into ${a.species}, away from ${b.species}, which is weak to them.` });
      }

      // --- Weather and terrain setters with Pokémon that use them.
      for (const src of [a.ability ?? '', ...a.moves]) {
        const w = WEATHER_SETTER[src];
        const tr = TERRAIN_SETTER[src];
        const users = w ? WEATHER_USERS[w] : tr ? TERRAIN_USERS[tr] : null;
        if (!users) continue;
        const field = (w ?? tr)!;
        // A partner that sets a different weather (or terrain) overwrites this one: a clash, not a combo.
        const own = WEATHER_SETTER[b.ability ?? ''] ?? TERRAIN_SETTER[b.ability ?? ''];
        if (own && own !== field && (w ? !!WEATHER_SETTER[b.ability ?? ''] : !!TERRAIN_SETTER[b.ability ?? ''])) continue;
        const perks = [b.ability ?? '', ...b.moves].filter(x => users[x]).map(x => users[x]);
        const boosted = FIELD_TYPE[field];
        const stab = boosted && typesOf(gen, b.species).includes(boosted) && attacks(gen, b).some(md => md!.type === boosted);
        if (!perks.length && !stab) continue;
        const by = `${a.species}'s ${src}`;
        out.push({
          kind: w ? 'weather' : 'terrain', members: [a.species, b.species], strength: perks.length ? 3 : 1,
          title: `${field}: ${a.species} + ${b.species}`,
          why: perks.length
            ? `${by} sets ${field}, and in it ${b.species} ${list([...new Set(perks)])}.`
            : `${by} sets ${field}, which powers up ${b.species}'s ${boosted} attacks by half.`,
        });
      }

      // --- Fake Out or redirection buying a turn for setup.
      const setup = b.moves.filter(m => SETUP.has(m));
      if (setup.length) {
        const helper = a.moves.includes('Follow Me') ? 'Follow Me' : a.moves.includes('Rage Powder') ? 'Rage Powder' : a.moves.includes('Fake Out') ? 'Fake Out' : '';
        if (helper) {
          out.push({ kind: 'support', members: [a.species, b.species], strength: 2, title: `${helper} + ${setup[0]}`,
            why: helper === 'Fake Out'
              ? `${a.species}'s Fake Out stops one foe for a turn, giving ${b.species} a safer ${setup[0]}.`
              : `${a.species}'s ${helper} draws the attacks, so ${b.species} can use ${setup[0]} in peace.` });
        }
      }

      // --- Helping Hand behind a spread attacker.
      if (a.moves.includes('Helping Hand')) {
        const spread = attacks(gen, b).find(md => md!.target === 'allAdjacentFoes' || md!.target === 'allAdjacent');
        if (spread) out.push({ kind: 'helping-hand', members: [a.species, b.species], strength: 1, title: `Helping Hand + ${spread.name}`,
          why: `Helping Hand makes ${b.species}'s ${spread.name} hit both foes 50% harder.` });
      }

      // --- Perish trap.
      if (has(a, 'Perish Song') && (TRAPPERS.has(b.ability ?? '') || b.moves.includes('Mean Look'))) {
        out.push({ kind: 'perish', members: [a.species, b.species], strength: 3, title: 'Perish trap',
          why: `${b.species} stops the foes from switching, so ${a.species}'s Perish Song knocks them out in three turns.` });
      }

      // --- Stat drops aimed at a Contrary partner become boosts; boosts aimed at a Simple partner double.
      const bAbility = abilityIn(gen, b);
      if (bAbility === 'Contrary' || bAbility === 'Simple') {
        const flip = bAbility === 'Contrary';
        const usable = a.moves.map(m => ({ m, b: targetBoosts(m) }))
          .filter((x): x is { m: string; b: Boosts } => !!x.b && Object.values(x.b).some(v => flip ? (v ?? 0) < 0 : (v ?? 0) > 0));
        if (usable.length) {
          const moves = usable.map(x => x.m);
          const fast = abilityIn(gen, a) === 'Prankster' ? ` Prankster makes ${moves.length > 1 ? 'them' : 'it'} go first.` : '';
          out.push({
            kind: 'stat-flip', members: [a.species, b.species], strength: 3, title: `${list(moves)} + ${bAbility}`,
            why: flip
              ? `${a.species} uses ${list(moves)} on its partner ${b.species}, and Contrary turns the drops into boosts (${usable.map(x => `${x.m}: ${describeBoosts(x.b, -1)}`).join('; ')}).${fast}`
              : `${a.species}'s ${list(moves)} on ${b.species} counts twice thanks to Simple (${usable.map(x => `${x.m}: ${describeBoosts(x.b, 2)}`).join('; ')}).${fast}`,
          });
        }
      }

      // --- Beat Up into Justified.
      if (a.moves.includes('Beat Up') && b.ability === 'Justified') {
        out.push({ kind: 'beat-up', members: [a.species, b.species], strength: 2, title: 'Beat Up + Justified',
          why: `${a.species}'s Beat Up hits ${b.species} with Dark moves, and Justified raises its Attack once per hit.` });
      }
    }
  }

  // --- Contrary on its own: attacks that lower the user's stats raise them instead.
  for (const m of mons) {
    if (abilityIn(gen, m) !== 'Contrary') continue;
    const drops = m.moves.map(x => ({ x, b: selfDrops(x) })).filter((d): d is { x: string; b: Boosts } => !!d.b);
    if (!drops.length) continue;
    const bulkOnly = drops.every(d => Object.keys(d.b).every(k => k === 'def' || k === 'spd'));
    out.push({ kind: 'stat-flip', members: [m.species], strength: 2, title: `Contrary + ${list(drops.map(d => d.x))}`,
      why: `Contrary turns ${list(drops.map(d => d.x))}'s drops into boosts, so every use makes ${m.species} ${bulkOnly ? 'bulkier' : 'stronger'} (${drops.map(d => `${d.x}: ${describeBoosts(d.b, -1)}`).join('; ')}).` });
  }

  // --- Speed modes, grouped: one setter with everyone who benefits.
  const slowAttackers = mons.filter(m => baseSpe(gen, m.species) <= 60 && attacks(gen, m).length);
  for (const s of mons.filter(m => m.moves.includes('Trick Room'))) {
    const users = slowAttackers.filter(m => m !== s).map(m => m.species);
    if (users.length) out.push({ kind: 'trick-room', members: [s.species, ...users], strength: users.length >= 2 ? 3 : 2, title: 'Trick Room',
      why: `${s.species} sets Trick Room so the slowest move first, and ${list(users)} ${users.length > 1 ? 'are' : 'is'} slow enough to strike before the foes.` });
  }
  const midSpeed = mons.filter(m => { const v = baseSpe(gen, m.species); return v >= 60 && v <= 110 && attacks(gen, m).length; });
  for (const s of mons.filter(m => m.moves.includes('Tailwind'))) {
    const users = midSpeed.filter(m => m !== s).map(m => m.species);
    if (users.length >= 2) out.push({ kind: 'tailwind', members: [s.species, ...users], strength: 2, title: 'Tailwind',
      why: `${s.species}'s Tailwind doubles the team's Speed for four turns, letting ${list(users)} outspeed even the fastest foes.` });
  }

  // --- Types: pairs that cover each other's weaknesses both ways.
  for (let i = 0; i < mons.length; i++) {
    for (let j = i + 1; j < mons.length; j++) {
      const [a, b] = [mons[i], mons[j]];
      const covers = (x: SynergyMon, y: SynergyMon) => ALL_ATTACK_TYPES.filter(t => into(gen, t, y) > 1 && into(gen, t, x) < 1);
      const ab = covers(a, b);
      const ba = covers(b, a);
      if (ab.length >= 2 && ba.length >= 2) {
        out.push({ kind: 'type-cover', members: [a.species, b.species], strength: 1, title: `${a.species} + ${b.species} typing`,
          why: `${a.species} takes the ${list(ab.slice(0, 3))} hits ${b.species} fears, and ${b.species} takes the ${list(ba.slice(0, 3))} hits ${a.species} fears.` });
      }
    }
  }

  // Several helpers backing the same setup ("Fake Out + Trick Room" from two Pokémon) become one card.
  const merged: Combo[] = [];
  for (const c of out) {
    const target = c.members[c.members.length - 1];
    const same = c.kind === 'support' && merged.find(m => m.kind === 'support' && m.title === c.title && m.members[m.members.length - 1] === target);
    if (!same) { merged.push(c); continue; }
    const helpers = [...same.members.slice(0, -1), c.members[0]];
    same.members = [...helpers, target];
    const [move, setup] = c.title.split(' + ');
    same.why = move === 'Fake Out'
      ? `${list(helpers)} both have Fake Out, so ${target} gets a safe turn to use ${setup} even if one is blocked.`
      : `${list(helpers)} can each use ${move}, so ${target} can use ${setup} in peace.`;
  }

  // Dedupe (same kind and members), strongest first.
  const seen = new Set<string>();
  return merged.filter(c => {
    const k = `${c.kind}|${c.title}|${[...c.members].sort().join(',')}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((x, y) => y.strength - x.strength);
}

const ALL_ATTACK_TYPES: TypeName[] = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying',
  'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];

export interface PairStat {
  a: string;
  b: string;
  /** P(b on the team | a on the team). */
  together: number;
  /** How much more often than b's overall usage: P(b | a) / usage(b). */
  lift: number;
  text: string;
}

/**
 * "Often paired": how much more often two Pokémon appear together than chance. Lift beats raw
 * co-usage, which would just say "everyone brings Incineroar".
 */
export function pairLift(usage: UsageData | null, a: string, b: string): PairStat | null {
  if (!usage) return null;
  const ua = usage.mons[a];
  const ub = usage.mons[b];
  if (!ua || !ub || !ub.usage) return null;
  const together = ua.teammates.find(([m]) => m === b)?.[1] ?? 0;
  if (!together) return null;
  const lift = together / ub.usage;
  return { a, b, together, lift, text: `${b} is on ${Math.round(together * 100)}% of ${a} teams, ${lift.toFixed(1)}× its usual rate.` };
}

/** Pairs within a team that players bring together far more than chance. */
export function oftenPaired(usage: UsageData | null, names: string[], minLift = 1.5): PairStat[] {
  const out: PairStat[] = [];
  for (const a of names) for (const b of names) {
    if (a >= b) continue;
    const ab = pairLift(usage, a, b);
    const ba = pairLift(usage, b, a);
    const best = [ab, ba].filter((p): p is PairStat => !!p).sort((x, y) => y.lift - x.lift)[0];
    if (best && best.lift >= minLift && best.together >= 0.1) out.push(best);
  }
  return out.sort((x, y) => y.lift - x.lift);
}
