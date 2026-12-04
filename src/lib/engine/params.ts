/**
 * Every tunable number the engine uses, in one place.
 *
 * Defaults are the original hand-set values. `scripts/calibrate.ts` fits them to public replays
 * and writes the result to `fitted.json`, which overrides the defaults here. Fitting only ever uses
 * *other* games, so the analysis of any one game still never sees that game's future.
 */
import fitted from './fitted.json';

export interface WinModel {
  /** Feature names, in the order of `weights` (see valueModel.ts). */
  features: string[];
  /** Logistic-regression weights: P(win) = sigmoid(weights · features). */
  weights: number[];
}

export interface EngineParams {
  /** Belief update: floor added to every likelihood so one unmodelled effect can't zero a set. */
  beliefEps: number;

  /** Opponent model (how a typical player picks): softmax sharpness over a move's immediate value. */
  foeTemp: number;
  /** Opponent model: how much a likely KO adds to a move's appeal, on top of its damage. */
  foeKo: number;
  /** Opponent model: Protect chance = base + threat × threat-weight, capped, cut when chained. */
  protectBase: number;
  protectThreat: number;
  protectCap: number;
  protectChain: number;
  /** Opponent model: extra weight on Fake Out when it is available. */
  fakeOutBoost: number;

  /** Share of the opponent model taken from how people actually play (rest: game-theory play). */
  popWeight: number;
  /** Sharpness of the game-theory (quantal response equilibrium) opponent. */
  eqTemp: number;
  /** A choice the equilibrium plays at least this often is a sound mixed play, never a mistake. */
  mixedFloor: number;

  /** Value of a KO on top of the HP it removes, when no win model is fitted. */
  koBonus: number;
  /** Win-probability model fitted on replays; null until calibrate has been run. */
  win: WinModel | null;
}

export const DEFAULT_PARAMS: EngineParams = {
  beliefEps: 0.04,
  foeTemp: 3,
  foeKo: 0.5,
  protectBase: 0.1,
  protectThreat: 0.45,
  protectCap: 0.55,
  protectChain: 0.25,
  fakeOutBoost: 3,
  popWeight: 0.75,
  eqTemp: 8,
  mixedFloor: 0.15,
  koBonus: 0.5,
  win: null,
};

interface FittedFile { params?: Partial<EngineParams>; fittedOn?: string | null }

/** Live parameters. Mutable only so the calibration script can try alternatives. */
export const params: EngineParams = { ...DEFAULT_PARAMS, ...((fitted as FittedFile).params ?? {}) };

export function setParams(p: Partial<EngineParams>): void {
  Object.assign(params, p);
}

export function resetParams(): void {
  Object.assign(params, DEFAULT_PARAMS, (fitted as FittedFile).params ?? {});
}

export const FITTED_ON: string | null = (fitted as FittedFile).fittedOn ?? null;
