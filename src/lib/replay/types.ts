export type SideID = 'p1' | 'p2';

/** What anyone watching the battle knew about one Pokémon at a point in time. */
export interface MonView {
  /** Stable key for the Pokémon across the battle: `${side}:${nickname}`. */
  key: string;
  side: SideID;
  nickname: string;
  species: string;
  /** Base species (pre-Mega) — the name used in team preview and usage stats. */
  baseSpecies: string;
  hpPct: number;
  fainted: boolean;
  /** True once it has been on the field (team-preview-only Pokémon are listed but unseen). */
  seen: boolean;
  status: string;
  boosts: Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'accuracy' | 'evasion', number>>;
  /** Item as revealed so far; empty when unknown. */
  item: string;
  /** Item that was revealed and is now gone (consumed, knocked off, flung). */
  lostItem: string;
  ability: string;
  moves: string[];
  teraType: string;
  terastallized: boolean;
  mega: boolean;
  /** Last move used, for Protect streaks and choice lock. */
  lastMove: string;
  /** True if it switched in this turn or last end-of-turn (Fake Out / First Impression eligible). */
  freshIn: boolean;
  volatiles: string[];
  active: boolean;
  slot: number | null;
}

export interface SideView {
  id: SideID;
  name: string;
  /** Pokémon keys in the slots, left then right. */
  active: Array<string | null>;
  /** Every Pokémon seen so far for this side (team preview + switch-ins). */
  mons: Record<string, MonView>;
  /** Species shown at team preview. */
  preview: string[];
  conditions: Record<string, { turnsLeft: number | null }>;
  megaUsed: boolean;
  teraUsed: boolean;
}

export interface FieldView {
  weather: string;
  terrain: string;
  trickRoom: boolean;
  trickRoomTurns: number | null;
  pseudo: string[];
}

export interface BattleView {
  turn: number;
  sides: Record<SideID, SideView>;
  field: FieldView;
}

export type Target =
  | { kind: 'foe' | 'ally' | 'self'; slot: number }
  | { kind: 'spread' }
  | { kind: 'field' };

export interface ChosenAction {
  side: SideID;
  slot: number;
  monKey: string;
  kind: 'move' | 'switch' | 'none';
  move?: string;
  target?: Target;
  switchTo?: string;
  mega?: boolean;
  tera?: boolean;
  /** Set when the choice could not be observed (flinch, full paralysis, fainted first, etc.). */
  prevented?: string;
}

export type LuckKind =
  | 'crit' | 'miss' | 'flinch' | 'full-para' | 'sleep-turn' | 'freeze' | 'confusion-hit'
  | 'secondary-status' | 'secondary-drop' | 'high-roll' | 'low-roll' | 'speed-tie' | 'quick-claw' | 'focus-sash';

export interface LuckEvent {
  kind: LuckKind;
  /** Side that benefited from the luck. */
  favours: SideID;
  monKey: string;
  detail: string;
  /** Prior probability of this happening, when it can be estimated. */
  probability?: number;
}

export interface DamageObservation {
  turn: number;
  attacker: MonView;
  defender: MonView;
  move: string;
  /** HP lost by the defender in percent points (from the /100 display). */
  lostPct: number;
  /** HP the defender had before the hit, in percent. */
  hpBefore: number;
  crit: boolean;
  spread: boolean;
  field: FieldView;
  attackerSideConds: string[];
  defenderSideConds: string[];
  helpingHand: boolean;
}

export interface TurnRecord {
  turn: number;
  /** State at the moment both players locked in their choices. */
  before: BattleView;
  actions: ChosenAction[];
  /** Replacements chosen after faints at the end of the turn. */
  replacements: ChosenAction[];
  luck: LuckEvent[];
  damage: DamageObservation[];
  faints: string[];
  /** Raw protocol lines of the turn, for display. */
  log: string[];
  /** Notes like Illusion reveals that make this turn's info unreliable. */
  warnings: string[];
  /** Moves in the order they were executed; speedStable is false once speed changed mid-turn. */
  order: Array<{ monKey: string; side: SideID; move: string; speedStable: boolean }>;
  /** State once the turn (and end-of-turn replacements) resolved. */
  after?: BattleView;
}

export interface FullSet {
  species: string;
  item?: string;
  ability?: string;
  moves: string[];
  teraType?: string;
  nature?: string;
  evs?: Partial<Record<'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe', number>>;
}

export interface ParsedBattle {
  id: string;
  formatId: string;
  formatName: string;
  players: Record<SideID, string>;
  ratings: Partial<Record<SideID, number>>;
  winner: SideID | null;
  /** Team preview, before any choice. */
  preview: Record<SideID, string[]>;
  leads: Record<SideID, string[]>;
  turns: TurnRecord[];
  /**
   * Everything each side revealed about its own Pokémon over the whole game. A player always
   * knows their own sets, so this is legal knowledge for that player's own side — and never used
   * for the opponent's side.
   */
  ownSets: Record<SideID, Record<string, FullSet>>;
  /** Open team sheets (|showteam|), when the format publishes them. Known to both players. */
  teamSheets: Partial<Record<SideID, FullSet[]>>;
  /** Keys of Pokémon brought to battle, in order of appearance. */
  brought: Record<SideID, string[]>;
}
