/**
 * Turns one turn's Showdown protocol lines into a short play-by-play in plain words, plus a board
 * the replay view can step through. Key events only: moves, HP changes, KOs, switches, Protect,
 * crits and misses, and abilities/items/field effects that change the battle.
 */
import type { BattleView, SideID } from './types';

export interface SwitchIn { side: SideID; slot: number; key: string; species: string; hp: number }

export interface FeedEvent {
  text: string;
  tone?: 'good' | 'bad' | 'luck';
  key?: string;
  hp?: number;
  status?: string;
  faint?: boolean;
  species?: string;
  switchIn?: SwitchIn;
}

// ---------------------------------------------------------------------------------------------
// Board state
// ---------------------------------------------------------------------------------------------

export interface BoardMon {
  key: string;
  side: SideID;
  species: string;
  /** False for team-preview Pokémon that have not come out yet. */
  seen: boolean;
  hp: number;
  status: string;
  fainted: boolean;
  boosts: Record<string, number>;
}

export interface Board {
  active: Record<SideID, Array<string | null>>;
  mons: Record<string, BoardMon>;
  weather: string;
  terrain: string;
  trickRoom: boolean;
  conditions: Record<SideID, string[]>;
}

export function boardFrom(view: BattleView): Board {
  const mons: Record<string, BoardMon> = {};
  for (const side of ['p1', 'p2'] as SideID[]) {
    for (const m of Object.values(view.sides[side].mons)) {
      mons[m.key] = {
        key: m.key, side, species: m.species, seen: m.seen, hp: m.fainted ? 0 : m.hpPct, status: m.status, fainted: m.fainted,
        boosts: Object.fromEntries(Object.entries(m.boosts).filter(([, v]) => v)) as Record<string, number>,
      };
    }
  }
  return {
    active: { p1: [...view.sides.p1.active], p2: [...view.sides.p2.active] },
    mons,
    weather: view.field.weather,
    terrain: view.field.terrain,
    trickRoom: view.field.trickRoom,
    conditions: { p1: Object.keys(view.sides.p1.conditions), p2: Object.keys(view.sides.p2.conditions) },
  };
}

/** Applies one event's board change (HP, KO, switch, status, forme), returning a new board. */
export function applyEvent(b: Board, e: Pick<FeedEvent, 'key' | 'hp' | 'faint' | 'status' | 'species' | 'switchIn'>): Board {
  const next: Board = { ...b, active: { p1: [...b.active.p1], p2: [...b.active.p2] }, mons: { ...b.mons } };
  if (e.switchIn) {
    const s = e.switchIn;
    next.active[s.side][s.slot] = s.key;
    const prev = next.mons[s.key];
    next.mons[s.key] = prev
      ? { ...prev, species: s.species || prev.species, hp: s.hp, seen: true, boosts: {} }
      : { key: s.key, side: s.side, species: s.species, seen: true, hp: s.hp, status: '', fainted: false, boosts: {} };
  }
  if (e.key && next.mons[e.key]) {
    const m = { ...next.mons[e.key] };
    if (e.hp !== undefined) m.hp = e.hp;
    if (e.status !== undefined) m.status = e.status;
    if (e.species) m.species = e.species;
    if (e.faint) { m.fainted = true; m.hp = 0; }
    next.mons[e.key] = m;
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Protocol → plain words
// ---------------------------------------------------------------------------------------------

const STAT: Record<string, string> = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'accuracy', evasion: 'evasiveness' };
const STATUS: Record<string, string> = { brn: 'was burned', par: 'was paralyzed', slp: 'fell asleep', psn: 'was poisoned', tox: 'was badly poisoned', frz: 'was frozen' };
const WEATHER: Record<string, string> = {
  SunnyDay: 'The sunlight turned harsh.', DesolateLand: 'The sunlight turned extremely harsh.', RainDance: 'It started to rain.',
  PrimordialSea: 'A heavy rain began to fall.', Sandstorm: 'A sandstorm kicked up.', Snowscape: 'It started to snow.', Snow: 'It started to snow.', Hail: 'It started to hail.',
  none: 'The weather cleared.',
};
const PROTECTS = /Protect|Detect|Spiky Shield|King's Shield|Baneful Bunker|Silk Trap|Burning Bulwark|Obstruct|Max Guard/;

function ident(s: string | undefined): { side: SideID; slot: number | null; key: string } | null {
  const m = /^(p[12])([ab])?: (.*)$/.exec((s ?? '').trim());
  return m ? { side: m[1] as SideID, slot: m[2] ? (m[2] === 'a' ? 0 : 1) : null, key: `${m[1]}:${m[3]}` } : null;
}

function condition(s: string | undefined): { hp: number; status: string; fainted: boolean } | null {
  if (!s) return null;
  const [hpPart, status = ''] = s.split(' ');
  if (hpPart === '0' || status === 'fnt') return { hp: 0, status: '', fainted: true };
  const m = /^(\d+)\/(\d+)/.exec(hpPart);
  if (!m) return null;
  return { hp: Math.round((Number(m[1]) / Number(m[2])) * 100), status, fainted: false };
}

const clean = (s: string) => s.replace(/^(move|item|ability): /, '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The plain-words play-by-play of one turn, from `me`'s seat: your Pokémon by name, theirs as
 * "the opposing X". `start` is the board when the turn began (for species and HP).
 */
export function turnFeed(log: string[], start: Board, me: SideID): FeedEvent[] {
  const out: FeedEvent[] = [];
  const species = new Map<string, string>(Object.values(start.mons).map(m => [m.key, m.species]));
  const hp = new Map<string, number>(Object.values(start.mons).map(m => [m.key, m.hp]));
  const name = (k: string | undefined) => {
    const id = ident(k);
    if (!id) return 'something';
    const sp = species.get(id.key) ?? id.key.split(':').slice(1).join(':');
    return id.side === me ? sp : `the opposing ${sp}`;
  };
  const Name = (k: string | undefined) => cap(name(k));
  const sideOwner = (s: string) => (s.startsWith(me) ? 'Your' : 'Their');

  for (const line of log) {
    const parts = line.split('|');
    const cmd = parts[1];
    const args = parts.slice(2).filter(a => !a.startsWith('['));
    const kw = parts.slice(2).filter(a => a.startsWith('['));
    const from = kw.find(k => k.startsWith('[from]'))?.slice(7).trim();
    switch (cmd) {
      case 'switch': case 'drag': {
        const id = ident(args[0]);
        if (!id || id.slot === null) break;
        const sp = args[1]?.split(',')[0] ?? '';
        species.set(id.key, sp);
        const c = condition(args[2]);
        hp.set(id.key, c?.hp ?? 100);
        out.push({
          text: id.side === me ? `You sent out ${sp}.` : `They sent out ${sp}.`,
          switchIn: { side: id.side, slot: id.slot, key: id.key, species: sp, hp: c?.hp ?? 100 },
          key: id.key, hp: c?.hp ?? 100,
        });
        break;
      }
      case 'replace': {
        const id = ident(args[0]);
        if (!id) break;
        const sp = args[1]?.split(',')[0] ?? '';
        out.push({ text: `${Name(args[0])} was really ${sp} in disguise!`, key: id.key, species: sp, tone: 'luck' });
        species.set(id.key, sp);
        break;
      }
      case 'detailschange': {
        const id = ident(args[0]);
        if (!id) break;
        const sp = args[1]?.split(',')[0] ?? '';
        species.set(id.key, sp);
        out.push({ text: `${Name(args[0])} transformed.`, key: id.key, species: sp });
        break;
      }
      case 'move': {
        const target = args[2];
        const spread = kw.some(k => k.startsWith('[spread]'));
        const onTarget = target && target !== args[0] && !spread && ident(target) ? ` on ${name(target)}` : '';
        out.push({ text: `${Name(args[0])} used ${args[1]}${onTarget}.` });
        break;
      }
      case '-damage': case '-heal': {
        const id = ident(args[0]);
        const c = condition(args[1]);
        if (!id || !c) break;
        const before = hp.get(id.key) ?? 100;
        hp.set(id.key, c.hp);
        const diff = Math.round(Math.abs(before - c.hp));
        if (!diff && !c.fainted) break;
        const why = from ? ` (${clean(from)})` : '';
        const mine = id.side === me;
        out.push(cmd === '-damage'
          ? { text: `${Name(args[0])} lost ${diff}%${why}.`, key: id.key, hp: c.hp, status: c.status, tone: mine ? 'bad' : 'good' }
          : { text: `${Name(args[0])} regained ${diff}%${why}.`, key: id.key, hp: c.hp, status: c.status, tone: mine ? 'good' : 'bad' });
        break;
      }
      case 'faint': {
        const id = ident(args[0]);
        if (!id) break;
        hp.set(id.key, 0);
        out.push({ text: `${Name(args[0])} fainted.`, key: id.key, faint: true, tone: id.side === me ? 'bad' : 'good' });
        break;
      }
      case '-crit': out.push({ text: `A critical hit on ${name(args[0])}!`, tone: 'luck' }); break;
      case '-miss': out.push({ text: `${Name(args[0])}'s attack missed${args[1] ? ` ${name(args[1])}` : ''}.`, tone: 'luck' }); break;
      case '-fail': out.push({ text: 'But it failed.' }); break;
      case '-immune': out.push({ text: `${Name(args[0])} wasn't affected.` }); break;
      case 'cant': {
        const r = clean(args[1] ?? '');
        out.push({ text: r === 'flinch' ? `${Name(args[0])} flinched and couldn't move.` : r === 'par' ? `${Name(args[0])} is paralyzed and couldn't move.` : r === 'slp' ? `${Name(args[0])} is fast asleep.` : `${Name(args[0])} couldn't move.`, tone: 'luck' });
        break;
      }
      case '-activate': {
        const what = clean(args[1] ?? '');
        if (PROTECTS.test(what)) out.push({ text: `${Name(args[0])} protected itself.` });
        else if (what === 'Focus Sash' || what === 'Sturdy') out.push({ text: `${Name(args[0])} hung on with ${what}!`, tone: 'luck' });
        break;
      }
      case '-status': {
        const id = ident(args[0]);
        if (!id) break;
        out.push({ text: `${Name(args[0])} ${STATUS[args[1]] ?? `got ${args[1]}`}.`, key: id.key, status: args[1], tone: id.side === me ? 'bad' : 'good' });
        break;
      }
      case '-curestatus': {
        const id = ident(args[0]);
        if (id) out.push({ text: `${Name(args[0])} was cured.`, key: id.key, status: '' });
        break;
      }
      case '-boost': case '-unboost': {
        const n = Number(args[2] ?? 1);
        if (!n) break;
        out.push({ text: `${Name(args[0])}'s ${STAT[args[1]] ?? args[1]} ${cmd === '-boost' ? 'rose' : 'fell'}${n >= 2 ? ' sharply' : ''}.` });
        break;
      }
      case '-ability': out.push({ text: `${Name(args[0])}'s ${args[1]}.` }); break;
      case '-enditem': {
        const item = clean(args[1] ?? '');
        out.push({ text: from?.includes('Knock Off') ? `${Name(args[0])} lost its ${item}.` : `${Name(args[0])} used up its ${item}.` });
        break;
      }
      case '-mega': out.push({ text: `${Name(args[0])} Mega Evolved!` }); break;
      case '-terastallize': out.push({ text: `${Name(args[0])} Terastallized into the ${args[1]} type!` }); break;
      case '-weather': if (!kw.some(k => k.startsWith('[upkeep]'))) out.push({ text: WEATHER[args[0]] ?? `The weather became ${args[0]}.` }); break;
      case '-fieldstart': out.push({ text: clean(args[0] ?? '') === 'Trick Room' ? 'Trick Room twisted the dimensions!' : `${clean(args[0] ?? '')} started.` }); break;
      case '-fieldend': out.push({ text: `${clean(args[0] ?? '')} ended.` }); break;
      case '-sidestart': out.push({ text: `${sideOwner(args[0] ?? '')} ${clean(args[1] ?? '')} started.` }); break;
      case '-sideend': out.push({ text: `${sideOwner(args[0] ?? '')} ${clean(args[1] ?? '')} ended.` }); break;
      default: break;
    }
  }
  return out;
}
