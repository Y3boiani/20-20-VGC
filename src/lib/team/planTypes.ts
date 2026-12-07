/**
 * A player's team plan, read from a brief ("Mega Staraptor + Whimsicott Tickle/Charm, Staraptor
 * max Speed and bulk") or filled in by hand. Types and labels only, so the page can import them;
 * checking and applying a plan live in plan.ts.
 */
import type { ArchetypeId } from '../knowledge/archetypes';

export const SPREAD_GOALS = ['max-speed', 'min-speed', 'max-attack', 'physical-bulk', 'special-bulk', 'bulk'] as const;
export type SpreadGoal = (typeof SPREAD_GOALS)[number];

export const SPREAD_GOAL_LABEL: Record<SpreadGoal, string> = {
  'max-speed': 'Max Speed', 'min-speed': 'Min Speed', 'max-attack': 'Max attack',
  'physical-bulk': 'Physical bulk', 'special-bulk': 'Special bulk', bulk: 'Bulk',
};

export interface PlanMon {
  /** Species, Megas as "Staraptor-Mega" (the usage-stats name). */
  species: string;
  /** Held item; a Mega always holds its stone. */
  item?: string;
  ability?: string;
  /** Moves the set must have (up to four). */
  moves: string[];
  spread: SpreadGoal[];
  /** Be faster than this Pokémon's fastest common spread. */
  outspeed?: string;
  /** The Pokémon the plan is built around; teammates are scored on protecting it. */
  main?: boolean;
}

export interface TeamPlan {
  mons: PlanMon[];
  /** Pokémon the player doesn't want. */
  avoid: string[];
  style?: ArchetypeId;
  /** The plan in one line, in the player's terms. */
  summary: string;
  /** What was dropped or changed while checking the plan, in plain words. */
  notes: string[];
}

/** A plan as it arrives from Gemini, the text reader or the page: nothing checked yet. */
export interface RawPlan {
  mons?: Array<{ species?: string; mega?: boolean; megaForme?: string; item?: string; ability?: string; moves?: string[]; spread?: string[]; outspeed?: string; main?: boolean }>;
  avoid?: string[];
  style?: string;
  summary?: string;
}

export const emptyPlan = (): TeamPlan => ({ mons: [], avoid: [], summary: '', notes: [] });
