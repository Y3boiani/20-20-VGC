import { Battle } from '@pkmn/client';
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import { Protocol } from '@pkmn/protocol';
import { Teams } from '@pkmn/sets';
import type {
  BattleView, ChosenAction, DamageObservation, FieldView, FullSet, LuckEvent, MonView,
  ParsedBattle, SideID, SideView, Target, TurnRecord,
} from './types';

type ClientPokemon = Battle['p1']['team'][number];
type ClientSide = Battle['p1'];

const gens = new Generations(Dex as never);

export interface RawReplay {
  id: string;
  format?: string;
  formatid?: string;
  players?: string[];
  log: string;
  rating?: number | null;
  /** Unix seconds the replay was uploaded (present on replays fetched from Showdown). */
  uploadtime?: number;
}

/** Status-based luck: `|cant|` reasons and their rough prior probability. */
const CANT_LUCK: Record<string, { kind: LuckEvent['kind']; p?: number }> = {
  flinch: { kind: 'flinch' },
  par: { kind: 'full-para', p: 0.25 },
  slp: { kind: 'sleep-turn' },
  frz: { kind: 'freeze', p: 0.8 },
};

const toKey = (side: SideID, nick: string) => `${side}:${nick}`;

function parseIdent(ident: string): { side: SideID; slot: number | null; nick: string } | null {
  const m = /^(p[12])([ab])?: (.*)$/.exec(ident.trim());
  if (!m) return null;
  return { side: m[1] as SideID, slot: m[2] ? (m[2] === 'a' ? 0 : 1) : null, nick: m[3] };
}

function baseSpeciesOf(forme: string) {
  return forme.replace(/-Mega(-[XYZ])?$/, '').replace(/-Primal$/, '');
}

function monView(p: ClientPokemon, side: SideID): MonView {
  const species = (p.speciesForme as string) || p.baseSpeciesForme;
  const condTurns = p.volatiles;
  return {
    key: toKey(side, p.name),
    side,
    nickname: p.name,
    species,
    baseSpecies: baseSpeciesOf(p.baseSpeciesForme || species),
    hpPct: p.maxhp ? Math.round((p.hp / p.maxhp) * 1000) / 10 : 100,
    // Team-preview Pokémon that have not come out yet have hp 0 of maxhp 0: not fainted.
    fainted: p.fainted || (p.maxhp > 0 && p.hp === 0),
    seen: p.maxhp > 0,
    status: p.status ?? '',
    boosts: { ...p.boosts },
    item: p.item ? (Dex.items.get(p.item).name || p.item) : '',
    lostItem: !p.item && p.lastItem ? (Dex.items.get(p.lastItem).name || p.lastItem) : '',
    ability: p.ability ? (Dex.abilities.get(p.ability).name || p.ability) : '',
    moves: p.moveSlots.map(m => m.name as string),
    teraType: (p.terastallized as string) || (p.teraType as string) || '',
    terastallized: !!p.terastallized,
    mega: /-Mega/.test(species),
    lastMove: p.lastMove ? (Dex.moves.get(p.lastMove).name || p.lastMove) : '',
    freshIn: !!p.newlySwitched,
    volatiles: Object.keys(condTurns ?? {}),
    active: false,
    slot: null,
  };
}

function sideView(s: ClientSide, preview: string[], megaUsed: boolean, teraUsed: boolean, fresh: Set<string>, commanding: Set<string>): SideView {
  const id: SideID = s.n === 0 ? 'p1' : 'p2';
  const mons: Record<string, MonView> = {};
  for (const p of s.team) {
    const v = monView(p, id);
    v.freshIn = fresh.has(v.key);
    if (commanding.has(v.key)) v.volatiles = [...v.volatiles, 'commanding'];
    mons[v.key] = v;
  }
  const active = s.active.map((p, i) => {
    if (!p || p.fainted) return null;
    const k = toKey(id, p.name);
    if (mons[k]) { mons[k].active = true; mons[k].slot = i; }
    return k;
  });
  const conditions: SideView['conditions'] = {};
  for (const [cid, c] of Object.entries(s.sideConditions)) {
    conditions[cid] = { turnsLeft: c.maxDuration ? c.maxDuration : null };
  }
  return { id, name: s.name, active, mons, preview, conditions, megaUsed, teraUsed };
}

function fieldView(b: Battle): FieldView {
  const pw = b.field.pseudoWeather as Record<string, { minDuration: number; maxDuration: number }>;
  return {
    weather: (b.field.weather as string) ?? '',
    terrain: (b.field.terrain as string) ?? '',
    trickRoom: !!pw['trickroom'],
    trickRoomTurns: pw['trickroom']?.maxDuration ?? null,
    pseudo: Object.keys(pw),
  };
}

export function parseReplay(raw: RawReplay): ParsedBattle {
  const battle = new Battle(gens as never);
  const lines = raw.log.split('\n');

  const preview: Record<SideID, string[]> = { p1: [], p2: [] };
  const leads: Record<SideID, string[]> = { p1: [], p2: [] };
  const brought: Record<SideID, string[]> = { p1: [], p2: [] };
  const teamSheets: ParsedBattle['teamSheets'] = {};
  const players: Record<SideID, string> = { p1: raw.players?.[0] ?? 'p1', p2: raw.players?.[1] ?? 'p2' };
  const ratings: ParsedBattle['ratings'] = {};
  const megaUsed: Record<SideID, boolean> = { p1: false, p2: false };
  const teraUsed: Record<SideID, boolean> = { p1: false, p2: false };
  let winner: SideID | null = null;
  let formatName = raw.format ?? '';

  const turns: TurnRecord[] = [];
  let cur: TurnRecord | null = null;
  /** Pokémon that came in since the last decision point (Fake Out eligibility). */
  let fresh = new Set<string>();
  let started = false;
  let movedThisTurn = new Set<string>();
  let anyMoveThisTurn = false;
  let lastMove: { attackerKey: string; move: string; spread: boolean; crits: Set<string>; attacker: MonView } | null = null;
  let helpingHand = new Set<string>();
  let speedStable = true;
  /** Tatsugiri currently inside a Dondozo (Commander): untargetable and unable to act. */
  const commanding = new Set<string>();

  const snapshot = (turn: number): BattleView => ({
    turn,
    sides: {
      p1: sideView(battle.p1, preview.p1, megaUsed.p1, teraUsed.p1, fresh, commanding),
      p2: sideView(battle.p2, preview.p2, megaUsed.p2, teraUsed.p2, fresh, commanding),
    },
    field: fieldView(battle),
  });

  const getMon = (ident: string): ClientPokemon | null => {
    const id = parseIdent(ident);
    if (!id) return null;
    const side = battle[id.side];
    if (id.slot !== null) {
      const a = side.active[id.slot];
      if (a && a.name === id.nick) return a;
    }
    return side.team.find(p => p.name === id.nick) ?? null;
  };

  const resolveTarget = (src: { side: SideID; slot: number | null }, targetIdent: string | undefined, move: string, kw: Record<string, unknown>): Target | undefined => {
    if (kw.spread !== undefined) return { kind: 'spread' };
    const mv = Dex.moves.get(move);
    if (['allAdjacentFoes', 'allAdjacent', 'all', 'foeSide', 'allySide', 'allies'].includes(mv.target)) {
      return mv.target === 'allAdjacentFoes' || mv.target === 'allAdjacent' ? { kind: 'spread' } : { kind: 'field' };
    }
    if (mv.target === 'self') return { kind: 'self', slot: src.slot ?? 0 };
    if (!targetIdent) return undefined;
    const t = parseIdent(targetIdent);
    if (!t || t.slot === null) return undefined;
    if (t.side !== src.side) return { kind: 'foe', slot: t.slot };
    if (t.slot === src.slot) return { kind: 'self', slot: t.slot };
    return { kind: 'ally', slot: t.slot };
  };

  const record = (a: Omit<ChosenAction, 'monKey'> & { monKey?: string }) => {
    if (!cur) return;
    const existing = cur.actions.find(x => x.side === a.side && x.slot === a.slot);
    if (existing) Object.assign(existing, a, { monKey: existing.monKey });
  };

  const finishTurn = () => {
    if (!cur) return;
    // Any slot with no observed action: either fainted first or did nothing visible.
    for (const a of cur.actions) {
      if (a.kind === 'none' && !a.prevented) {
        const mon = cur.before.sides[a.side].mons[a.monKey];
        const faintedThisTurn = cur.faints.includes(a.monKey);
        a.prevented = faintedThisTurn ? 'fainted before moving' : (mon ? 'no visible action' : 'unknown');
      }
    }
    cur.after = snapshot(cur.turn);
    turns.push(cur);
    cur = null;
  };

  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    const { args, kwArgs } = Protocol.parseBattleLine(line as never) as unknown as { args: string[]; kwArgs: Record<string, unknown> };
    const cmd = args[0];

    // --- capture info that must be read before the client applies the line -------------------
    if (cmd === '-damage' && cur && !kwArgs.from && lastMove) {
      const target = getMon(args[1]);
      const id = parseIdent(args[1]);
      if (target && id) {
        const before = monView(target, id.side);
        const hpAfter = parseHP(args[2]);
        if (hpAfter !== null) {
          const lost = before.hpPct - hpAfter;
          const atkSide = lastMove.attacker.side;
          const defSide = id.side;
          cur.damage.push({
            turn: cur.turn,
            attacker: lastMove.attacker,
            defender: before,
            move: lastMove.move,
            lostPct: lost,
            hpBefore: before.hpPct,
            crit: lastMove.crits.has(before.key),
            spread: lastMove.spread,
            field: fieldView(battle),
            attackerSideConds: Object.keys(battle[atkSide].sideConditions),
            defenderSideConds: Object.keys(battle[defSide].sideConditions),
            helpingHand: helpingHand.has(lastMove.attackerKey),
          });
        }
      }
    }

    battle.add(args as never, kwArgs as never);

    switch (cmd) {
      case 'player': {
        const side = args[1] as SideID;
        if (args[2]) players[side] = args[2];
        if (args[4]) ratings[side] = Number(args[4]) || undefined;
        break;
      }
      case 'tier': formatName = args[1]; break;
      case 'poke': {
        const side = args[1] as SideID;
        preview[side].push(args[2].split(',')[0]);
        break;
      }
      case 'showteam': {
        const side = args[1] as SideID;
        // With the dex, packed names ("GoodasGold", "Uturn") come back as written, not guessed from capitals.
        const team = Teams.unpackTeam(args.slice(2).join('|'), Dex as unknown as Parameters<typeof Teams.unpackTeam>[1]);
        if (team) {
          teamSheets[side] = team.team.map(s => ({
            species: s.species, item: s.item, ability: s.ability, moves: s.moves,
            teraType: s.teraType, nature: s.nature || undefined,
          }));
        }
        break;
      }
      case 'start': started = true; break;
      case 'switch': case 'drag': case 'replace': {
        const id = parseIdent(args[1]);
        if (!id) break;
        const key = toKey(id.side, id.nick);
        if (!brought[id.side].includes(key)) brought[id.side].push(key);
        if (cmd === 'replace') {
          cur?.warnings.push(`Illusion broken: ${args[1]} was really ${args[2].split(',')[0]}. Earlier reads of this slot were based on the disguise.`);
          break;
        }
        fresh.add(key);
        if (!cur && started && id.slot !== null && leads[id.side].length < 2) leads[id.side].push(key);
        if (cur && cmd === 'switch' && id.slot !== null) {
          if (!anyMoveThisTurn) {
            record({ side: id.side, slot: id.slot, kind: 'switch', switchTo: key });
          } else {
            // Post-faint replacement or a pivot switch-in (U-turn, Eject Button...).
            cur.replacements.push({ side: id.side, slot: id.slot, monKey: key, kind: 'switch', switchTo: key });
          }
        }
        break;
      }
      case 'turn': {
        finishTurn();
        const n = Number(args[1]);
        const before = snapshot(n);
        fresh = new Set();
        movedThisTurn = new Set();
        anyMoveThisTurn = false;
        lastMove = null;
        helpingHand = new Set();
        speedStable = true;
        const actions: ChosenAction[] = [];
        for (const side of ['p1', 'p2'] as SideID[]) {
          before.sides[side].active.forEach((k, slot) => {
            if (k) actions.push({ side, slot, monKey: k, kind: 'none' });
          });
        }
        cur = { turn: n, before, actions, replacements: [], luck: [], damage: [], faints: [], log: [], warnings: [], order: [] };
        break;
      }
      case 'move': {
        if (!cur) break;
        const id = parseIdent(args[1]);
        if (!id || id.slot === null) break;
        const key = toKey(id.side, id.nick);
        const mon = getMon(args[1]);
        const attacker = mon ? monView(mon, id.side) : null;
        const fromEffect = kwArgs.from !== undefined;
        if (attacker) {
          lastMove = { attackerKey: key, move: args[2], spread: kwArgs.spread !== undefined, crits: new Set(), attacker };
        }
        if (!fromEffect) anyMoveThisTurn = true;
        if (!fromEffect && !movedThisTurn.has(key)) {
          movedThisTurn.add(key);
          cur.order.push({ monKey: key, side: id.side, move: args[2], speedStable });
          const target = resolveTarget(id, args[3], args[2], kwArgs);
          record({ side: id.side, slot: id.slot, kind: 'move', move: args[2], target });
          if (args[2] === 'Helping Hand' && args[3]) {
            const t = parseIdent(args[3]);
            if (t) helpingHand.add(toKey(t.side, t.nick));
          }
        }
        const missT = args[3] ? parseIdent(args[3]) : null;
        if (kwArgs.miss !== undefined && args[3] && !(missT && commanding.has(toKey(missT.side, missT.nick)))) {
          const t = parseIdent(args[3]);
          if (t) pushMiss(cur, id.side, key, args[2], t.side);
        }
        break;
      }
      case 'cant': {
        if (!cur) break;
        const id = parseIdent(args[1]);
        if (!id || id.slot === null) break;
        const key = toKey(id.side, id.nick);
        anyMoveThisTurn = true;
        movedThisTurn.add(key);
        const reason = args[2];
        record({ side: id.side, slot: id.slot, kind: args[3] ? 'move' : 'none', move: args[3] || undefined, prevented: reason });
        const luck = CANT_LUCK[reason];
        if (luck) {
          cur.luck.push({
            kind: luck.kind, favours: id.side === 'p1' ? 'p2' : 'p1', monKey: key,
            detail: `${id.nick} ${reason === 'flinch' ? 'flinched' : reason === 'par' ? 'was fully paralysed' : reason === 'slp' ? 'stayed asleep' : 'was frozen solid'}`,
            probability: luck.p,
          });
        }
        break;
      }
      case '-crit': {
        if (!cur || !lastMove) break;
        const t = parseIdent(args[1]);
        if (!t) break;
        lastMove.crits.add(toKey(t.side, t.nick));
        cur.luck.push({
          kind: 'crit', favours: lastMove.attacker.side, monKey: lastMove.attackerKey,
          detail: `${lastMove.attacker.nickname}'s ${lastMove.move} crit ${t.nick}`, probability: 1 / 24,
        });
        break;
      }
      case '-miss': {
        if (!cur || !args[2]) break;
        const s = parseIdent(args[1]);
        const t = parseIdent(args[2]);
        // "Misses" into semi-invulnerable targets (Commander, Fly, Dig...) are not accuracy luck.
        const tm = getMon(args[2]);
        const SEMI = ['fly', 'dig', 'dive', 'bounce', 'phantomforce', 'shadowforce', 'skydrop'];
        const tid = parseIdent(args[2]);
        if (tid && commanding.has(toKey(tid.side, tid.nick))) break;
        if (tm && Object.keys(tm.volatiles ?? {}).some(v => SEMI.includes(v))) break;
        if (s && t) pushMiss(cur, s.side, toKey(s.side, s.nick), lastMove?.move ?? 'its move', t.side);
        break;
      }
      case '-status': {
        if (args[2] === 'par') speedStable = false;
        if (!cur || kwArgs.from || !lastMove) break;
        const t = parseIdent(args[1]);
        if (!t || t.side === lastMove.attacker.side) break;
        const mv = Dex.moves.get(lastMove.move);
        if (mv.category !== 'Status') {
          const chance = mv.secondary?.chance ?? mv.secondaries?.[0]?.chance;
          cur.luck.push({
            kind: 'secondary-status', favours: lastMove.attacker.side, monKey: lastMove.attackerKey,
            detail: `${lastMove.move} inflicted ${args[2]} on ${t.nick}`, probability: chance ? chance / 100 : undefined,
          });
        }
        break;
      }
      case '-activate': {
        const id = parseIdent(args[1]);
        if (id && /Commander/i.test(args[2] ?? '')) commanding.add(toKey(id.side, id.nick));
        if (!cur) break;
        if (id && /confusion/i.test(args[2] ?? '')) break;
        if (id && /Quick Claw/i.test(args[2] ?? '')) {
          cur.luck.push({ kind: 'quick-claw', favours: id.side, monKey: toKey(id.side, id.nick), detail: `${id.nick}'s Quick Claw activated`, probability: 0.2 });
        }
        break;
      }
      case '-enditem': {
        if (!cur) break;
        const id = parseIdent(args[1]);
        if (id && /Focus Sash/i.test(args[2] ?? '')) {
          cur.luck.push({ kind: 'focus-sash', favours: id.side, monKey: toKey(id.side, id.nick), detail: `${id.nick} hung on with Focus Sash` });
        }
        break;
      }
      case '-mega': {
        const id = parseIdent(args[1]);
        if (!id) break;
        megaUsed[id.side] = true;
        if (cur && id.slot !== null) {
          const a = cur.actions.find(x => x.side === id.side && x.slot === id.slot);
          if (a) a.mega = true;
        }
        break;
      }
      case '-terastallize': {
        const id = parseIdent(args[1]);
        if (!id) break;
        teraUsed[id.side] = true;
        if (cur && id.slot !== null) {
          const a = cur.actions.find(x => x.side === id.side && x.slot === id.slot);
          if (a) a.tera = true;
        }
        break;
      }
      case '-boost': case '-unboost': case '-setboost': case '-clearboost': case '-clearallboost': case '-clearnegativeboost': {
        if (args[2] === 'spe' || !args[2] || cmd.startsWith('-clear')) speedStable = false;
        break;
      }
      case '-sidestart': case '-fieldstart': case '-sideend': case '-fieldend': {
        if (/Tailwind|Trick Room/.test(args[2] ?? args[1] ?? '')) speedStable = false;
        break;
      }
      case 'faint': {
        const id = parseIdent(args[1]);
        // Commander ends when either half of the pair goes down.
        if (id) for (const k of [...commanding]) if (k.startsWith(`${id.side}:`)) commanding.delete(k);
        if (cur && id) cur.faints.push(toKey(id.side, id.nick));
        break;
      }
      case 'win': {
        winner = args[1] === players.p1 ? 'p1' : args[1] === players.p2 ? 'p2' : null;
        break;
      }
    }
    if (cur && cmd !== 'turn') cur.log.push(line);
  }
  finishTurn();

  // What each player knew about their own Pokémon (everything revealed by game end).
  const ownSets: ParsedBattle['ownSets'] = { p1: {}, p2: {} };
  for (const side of ['p1', 'p2'] as SideID[]) {
    for (const p of battle[side].team) {
      const v = monView(p, side);
      ownSets[side][v.key] = {
        species: v.baseSpecies,
        item: v.item || v.lostItem || undefined,
        ability: v.ability || undefined,
        moves: v.moves,
        teraType: v.teraType || undefined,
      };
    }
  }

  return {
    id: raw.id,
    formatId: raw.formatid ?? raw.id.replace(/-\d+.*$/, ''),
    formatName,
    players,
    ratings,
    winner,
    preview,
    leads,
    turns,
    ownSets,
    teamSheets,
    brought,
  };
}

function pushMiss(cur: TurnRecord, side: SideID, key: string, move: string, targetSide: SideID) {
  if (cur.luck.some(l => l.kind === 'miss' && l.monKey === key)) return;
  const acc = Dex.moves.get(move).accuracy;
  const p = typeof acc === 'number' ? 1 - acc / 100 : undefined;
  if (targetSide === side) return;
  cur.luck.push({
    kind: 'miss', favours: targetSide, monKey: key,
    detail: `${key.split(':')[1]}'s ${move} missed`, probability: p,
  });
}

function parseHP(s: string | undefined): number | null {
  if (!s) return null;
  if (s.startsWith('0')) return 0;
  const m = /^(\d+)\/(\d+)/.exec(s);
  if (!m) return null;
  return Math.round((Number(m[1]) / Number(m[2])) * 1000) / 10;
}

/** Accepts a replay URL, a bare replay id, or the raw JSON/log text. */
export function replayIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  const m = /replay\.pokemonshowdown\.com\/([a-z0-9-]+)/i.exec(trimmed)
    ?? /^([a-z0-9]+(?:-[a-z0-9]+)*-\d+(?:-[a-z0-9]+pw)?)$/i.exec(trimmed);
  return m ? m[1].toLowerCase() : null;
}
