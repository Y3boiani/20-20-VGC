/**
 * How much a change on the board is worth, measured in chances to win.
 *
 * A logistic-regression model, fitted on public replays by `scripts/calibrate.ts`, turns a board
 * into P(win) from a few plain features. The engine does not use that probability directly: it
 * uses the model's *slope* at the current board, which says how much 1% HP, a KO or a Tailwind is
 * worth right now. Values stay in the familiar unit (1% HP at an even board = 0.01), so a KO is
 * worth `ko` on top of its HP, and every swing shrinks as a game gets lopsided, where single turns
 * matter less.
 *
 * Without a fitted model the original hand-set scale is used: 1% HP = 0.01, a KO adds 0.5.
 */
import type { BattleView, SideID } from '../replay/types';
import type { WinModel } from './params';
import { params } from './params';

export const WIN_FEATURES = ['mons', 'hp', 'tailwind', 'gimmick', 'status', 'boosts'] as const;

/** Pokémon each side brings in VGC. */
const BROUGHT = 4;

export type Gimmick = 'tera' | 'mega' | null;

function sideStats(view: BattleView, side: SideID, gimmick: Gimmick) {
  const s = view.sides[side];
  const mons = Object.values(s.mons);
  const fainted = mons.filter(m => m.fainted).length;
  const alive = Math.max(0, BROUGHT - fainted);
  // `mons` holds only Pokémon that have been on the field; the rest of the four brought are unseen
  // and count at full HP.
  const seen = mons.filter(m => !m.fainted);
  const hp = seen.reduce((a, m) => a + m.hpPct / 100, 0) + Math.max(0, alive - seen.length);
  const status = mons.filter(m => !m.fainted && m.status && m.status !== 'fnt').length;
  let boosts = 0;
  for (const k of s.active) {
    const m = k ? s.mons[k] : undefined;
    if (!m || m.fainted) continue;
    const b = m.boosts;
    boosts += Math.max(-6, Math.min(6, (b.atk ?? 0) + (b.spa ?? 0) + (b.spe ?? 0) + 0.5 * ((b.def ?? 0) + (b.spd ?? 0))));
  }
  const tailwind = 'tailwind' in s.conditions ? 1 : 0;
  const gim = gimmick === 'tera' ? (s.teraUsed ? 0 : 1) : gimmick === 'mega' ? (s.megaUsed ? 0 : 1) : 0;
  return { alive, hp, tailwind, gim, status, boosts: boosts / 2 };
}

/** Features from `me`'s point of view: my side minus theirs. */
export function winFeatures(view: BattleView, me: SideID, gimmick: Gimmick): number[] {
  const a = sideStats(view, me, gimmick);
  const b = sideStats(view, me === 'p1' ? 'p2' : 'p1', gimmick);
  return [a.alive - b.alive, a.hp - b.hp, a.tailwind - b.tailwind, a.gim - b.gim, a.status - b.status, a.boosts - b.boosts];
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export function winProb(model: WinModel, x: number[]): number {
  return sigmoid(model.weights.reduce((acc, w, i) => acc + w * (x[i] ?? 0), 0));
}

export interface ValueScale {
  /** Multiplies every swing this turn: 1 at an even board, smaller when one side is far ahead. */
  factor: number;
  /** Value of a KO on top of the HP it removes. */
  ko: number;
  /** Value of having Tailwind up for its turns, in the same unit; null = use the speed heuristic. */
  tailwind: number | null;
  /** Model's P(win) for `me` before the turn; null without a model. */
  pWin: number | null;
}

export function valueScale(view: BattleView, me: SideID, gimmick: Gimmick): ValueScale {
  const m = params.win;
  const iHp = m?.features.indexOf('hp') ?? -1;
  const wHp = m && iHp >= 0 ? m.weights[iHp] : 0;
  if (!m || !(wHp > 0)) return { factor: 1, ko: params.koBonus, tailwind: null, pWin: null };
  const w = (name: string) => { const i = m.features.indexOf(name); return i >= 0 ? m.weights[i] : 0; };
  const p = winProb(m, winFeatures(view, me, gimmick));
  // A weight with the wrong sign means the data couldn't separate that effect (e.g. Tailwind gets
  // set mostly by the side that is behind); keep the hand-set value for it rather than trust it.
  const ko = w('mons') / wHp, tw = w('tailwind') / wHp;
  return {
    factor: 4 * p * (1 - p),
    ko: ko > 0 ? Math.min(3, ko) : params.koBonus,
    tailwind: tw > 0 ? Math.min(1.5, tw) : null,
    pWin: p,
  };
}

export function gimmickOf(gimmicks: string[]): Gimmick {
  return gimmicks.includes('tera') ? 'tera' : gimmicks.includes('mega') ? 'mega' : null;
}

/**
 * Fits P(win) = sigmoid(w · x) by Newton's method with a small ridge penalty. No intercept: the
 * features are differences, so an even board is 50/50 by construction.
 */
export function fitLogistic(X: number[][], y: number[], ridge = 1e-2, iters = 25): number[] {
  const d = X[0]?.length ?? 0;
  let w = new Array(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(d).fill(0);
    const H = Array.from({ length: d }, () => new Array(d).fill(0));
    for (let n = 0; n < X.length; n++) {
      const x = X[n];
      const p = sigmoid(w.reduce((a, wi, i) => a + wi * x[i], 0));
      const r = p - y[n];
      const s = p * (1 - p);
      for (let i = 0; i < d; i++) {
        g[i] += r * x[i];
        for (let j = 0; j < d; j++) H[i][j] += s * x[i] * x[j];
      }
    }
    for (let i = 0; i < d; i++) { g[i] += ridge * w[i]; H[i][i] += ridge; }
    const step = solve(H, g);
    w = w.map((wi, i) => wi - step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-7) break;
  }
  return w;
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const v = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / v;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}
