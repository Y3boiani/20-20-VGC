/**
 * Move semantics the damage calculator does not capture: targeting, protection, redirection,
 * speed control, and a value estimate for common VGC support moves. Values are in
 * "Pokémon-equivalents" (1.0 ≈ one full-health Pokémon), the same unit as the evaluator.
 */
import { Dex } from '@pkmn/dex';

export const PROTECT_MOVES = new Set([
  'Protect', 'Detect', 'Spiky Shield', "King's Shield", 'Baneful Bunker', 'Silk Trap', 'Burning Bulwark', 'Obstruct', 'Max Guard',
]);
export const REDIRECT_MOVES = new Set(['Follow Me', 'Rage Powder', 'Spotlight']);
export const PIVOT_MOVES = new Set(['U-turn', 'Volt Switch', 'Flip Turn', 'Parting Shot', 'Teleport', 'Baton Pass', 'Chilly Reception', 'Shed Tail']);
export const SPEED_DROP_MOVES: Record<string, number> = {
  'Icy Wind': 1, Electroweb: 1, 'Rock Tomb': 1, Bulldoze: 1, 'Mud Shot': 1, 'Low Sweep': 1, 'Glaciate': 1, 'Scary Face': 2, 'String Shot': 2, 'Cotton Spore': 2,
};
export const SELF_DROP: Record<string, number> = {
  'Draco Meteor': 0.12, Overheat: 0.12, 'Leaf Storm': 0.12, 'Psycho Boost': 0.12, 'Fleur Cannon': 0.12, 'Make It Rain': 0.05,
  'Close Combat': 0.05, 'Superpower': 0.06, "Headlong Rush": 0.05, 'Armor Cannon': 0.05, 'V-create': 0.06, 'Hammer Arm': 0.03, 'Spin Out': 0.06,
};
export const RECOIL: Record<string, number> = {
  'Flare Blitz': 1 / 3, 'Brave Bird': 1 / 3, 'Wave Crash': 1 / 3, 'Wood Hammer': 1 / 3, 'Head Smash': 1 / 2, 'Double-Edge': 1 / 3,
  'Volt Tackle': 1 / 3, 'Take Down': 1 / 4, 'Head Charge': 1 / 4, 'Wild Charge': 1 / 4, 'Submission': 1 / 4, 'Light of Ruin': 1 / 2, 'Chloroblast': 0.5,
};
export const FOE_DEBUFF: Record<string, { stat: 'atk' | 'spa' | 'def' | 'spd'; stages: number }> = {
  Snarl: { stat: 'spa', stages: 1 }, 'Struggle Bug': { stat: 'spa', stages: 1 }, 'Mystical Fire': { stat: 'spa', stages: 1 },
  'Breaking Swipe': { stat: 'atk', stages: 1 }, Lunge: { stat: 'atk', stages: 1 }, 'Trop Kick': { stat: 'atk', stages: 1 },
  'Spirit Break': { stat: 'spa', stages: 1 }, 'Skitter Smack': { stat: 'spa', stages: 1 }, 'Fake Tears': { stat: 'spd', stages: 2 },
  'Acid Spray': { stat: 'spd', stages: 2 }, 'Screech': { stat: 'def', stages: 2 }, 'Charm': { stat: 'atk', stages: 2 },
  'Parting Shot': { stat: 'atk', stages: 1 }, 'Noble Roar': { stat: 'atk', stages: 1 }, 'Feather Dance': { stat: 'atk', stages: 2 },
};
/** Moves that knock out (or remove) their own user. */
export const SELF_KO = new Set(['Final Gambit', 'Explosion', 'Self-Destruct', 'Misty Explosion', 'Memento', 'Healing Wish', 'Lunar Dance', 'Destiny Bond']);
export const SETUP: Record<string, number> = {
  'Swords Dance': 0.3, 'Nasty Plot': 0.3, 'Calm Mind': 0.2, 'Dragon Dance': 0.3, 'Quiver Dance': 0.35, 'Bulk Up': 0.2,
  'Belly Drum': 0.35, 'Shell Smash': 0.4, 'Coaching': 0.15, 'Decorate': 0.25, 'Howl': 0.12, 'Victory Dance': 0.35, 'Tidy Up': 0.3,
  'Iron Defense': 0.1, 'Agility': 0.15, 'Geomancy': 0.45, 'Coil': 0.2, 'Growth': 0.2, 'Work Up': 0.15, 'Curse': 0.15,
};
export const SLEEP_MOVES = new Set(['Spore', 'Sleep Powder', 'Hypnosis', 'Yawn', 'Lovely Kiss', 'Sing', 'Dark Void', 'Grass Whistle']);
export const HEAL_SELF: Record<string, number> = {
  Recover: 0.5, Roost: 0.5, 'Slack Off': 0.5, 'Soft-Boiled': 0.5, 'Milk Drink': 0.5, 'Shore Up': 0.5, Synthesis: 0.5,
  'Moonlight': 0.5, 'Morning Sun': 0.5, Rest: 1, 'Strength Sap': 0.4, 'Life Dew': 0.25, 'Jungle Healing': 0.25, 'Lunar Blessing': 0.25,
};

export function moveData(name: string) {
  return Dex.moves.get(name);
}

export function priorityOf(move: string, ability: string, terrain: string, hpPct = 100): number {
  const m = Dex.moves.get(move);
  if (!m.exists) return 0;
  let p = m.priority;
  if (ability === 'Prankster' && m.category === 'Status') p += 1;
  if (ability === 'Gale Wings' && m.type === 'Flying' && hpPct >= 100) p += 1;
  if (ability === 'Triage' && m.flags.heal) p += 3;
  if (m.name === 'Grassy Glide' && terrain === 'grassyterrain') p += 1;
  return p;
}

export function isStatus(move: string) {
  return Dex.moves.get(move).category === 'Status';
}

export type TargetKind = 'foe' | 'spread' | 'ally' | 'self' | 'field' | 'any';

/** How the move is aimed, collapsed to what matters for choosing targets. */
export function targetKind(move: string): TargetKind {
  const t = Dex.moves.get(move).target;
  switch (t) {
    case 'normal': case 'adjacentFoe': case 'randomNormal': return 'foe';
    case 'any': return 'any';
    case 'allAdjacentFoes': case 'allAdjacent': return 'spread';
    case 'adjacentAlly': case 'adjacentAllyOrSelf': return 'ally';
    case 'self': return 'self';
    default: return 'field';
  }
}
