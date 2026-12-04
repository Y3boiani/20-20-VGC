/**
 * Solvers for one turn of doubles seen as a zero-sum matrix game: both players pick at the same
 * time, rows are your joint actions, columns the opponent's, and M[i][j] is your expected value.
 *
 * - `solveNash` finds the minimax strategies (regret matching+), the "unexploitable" play.
 * - `solveQRE` finds the logit quantal-response equilibrium: each side plays softmax(temp × value)
 *   against the other. Low temp = noisy players; high temp approaches Nash. It is computed with
 *   magnetic mirror descent, which converges quickly for this regularised problem.
 */

export interface Solution {
  /** Row player's mixed strategy (maximises). */
  row: number[];
  /** Column player's mixed strategy (minimises). */
  col: number[];
  /** Expected value row · M · col. */
  value: number;
}

function rowValues(M: number[][], y: number[]): number[] {
  return M.map(r => r.reduce((a, v, j) => a + v * y[j], 0));
}

function colValues(M: number[][], x: number[]): number[] {
  const n = M[0]?.length ?? 0;
  const out = new Array(n).fill(0);
  for (let i = 0; i < M.length; i++) {
    const xi = x[i];
    if (!xi) continue;
    for (let j = 0; j < n; j++) out[j] += xi * M[i][j];
  }
  return out;
}

export function gameValue(M: number[][], x: number[], y: number[]): number {
  return rowValues(M, y).reduce((a, v, i) => a + v * x[i], 0);
}

export function softmax(v: number[], temp: number): number[] {
  const m = Math.max(...v);
  const e = v.map(x => Math.exp(temp * (x - m)));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map(x => x / s);
}

/** Minimax (Nash) strategies by alternating regret matching+ with linear averaging. */
export function solveNash(M: number[][], iters = 3000): Solution {
  const m = M.length, n = M[0]?.length ?? 0;
  if (!m || !n) return { row: new Array(m).fill(m ? 1 / m : 0), col: new Array(n).fill(n ? 1 / n : 0), value: 0 };
  const Rx = new Array(m).fill(0), Ry = new Array(n).fill(0);
  const Sx = new Array(m).fill(0), Sy = new Array(n).fill(0);
  const strat = (R: number[]) => {
    const s = R.reduce((a, r) => a + Math.max(0, r), 0);
    return s > 0 ? R.map(r => Math.max(0, r) / s) : R.map(() => 1 / R.length);
  };
  for (let t = 1; t <= iters; t++) {
    const x = strat(Rx);
    const y0 = strat(Ry);
    const u = rowValues(M, y0);
    const ux = u.reduce((a, v, i) => a + v * x[i], 0);
    for (let i = 0; i < m; i++) Rx[i] = Math.max(0, Rx[i] + u[i] - ux);
    const x1 = strat(Rx);
    const c = colValues(M, x1);
    const y = strat(Ry);
    const cy = c.reduce((a, v, j) => a + v * y[j], 0);
    for (let j = 0; j < n; j++) Ry[j] = Math.max(0, Ry[j] + cy - c[j]);
    for (let i = 0; i < m; i++) Sx[i] += t * x1[i];
    for (let j = 0; j < n; j++) Sy[j] += t * y[j];
  }
  const sx = Sx.reduce((a, b) => a + b, 0), sy = Sy.reduce((a, b) => a + b, 0);
  const row = Sx.map(v => v / sx), col = Sy.map(v => v / sy);
  return { row, col, value: gameValue(M, row, col) };
}

/**
 * Logit QRE: row = softmax(temp · M·col), col = softmax(−temp · Mᵀ·row).
 * Magnetic mirror descent with a uniform magnet: log x ← (log x + η·q) / (1 + η/temp).
 */
export function solveQRE(M: number[][], temp: number, maxIters = 3000, tol = 1e-9): Solution {
  const m = M.length, n = M[0]?.length ?? 0;
  if (!m || !n) return { row: new Array(m).fill(m ? 1 / m : 0), col: new Array(n).fill(n ? 1 / n : 0), value: 0 };
  let maxAbs = 1e-9;
  for (const r of M) for (const v of r) maxAbs = Math.max(maxAbs, Math.abs(v));
  const alpha = 1 / temp;
  const eta = Math.min(2 * temp, 0.5 / maxAbs);
  let lx = new Array(m).fill(0), ly = new Array(n).fill(0);
  const norm = (l: number[]) => {
    const mx = Math.max(...l);
    const e = l.map(v => Math.exp(v - mx));
    const s = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / s);
  };
  let x = norm(lx), y = norm(ly);
  const stepX = (l: number[], q: number[]) => l.map((v, i) => (v + eta * q[i]) / (1 + eta * alpha));
  for (let t = 0; t < maxIters; t++) {
    // Extragradient (mirror-prox): look ahead half a step, then step using the look-ahead values.
    // Plain simultaneous steps cycle when players are sharp; this stays stable at η ≈ 1/L.
    const hx = norm(stepX(lx, rowValues(M, y)));
    const hy = norm(stepX(ly, colValues(M, x).map(v => -v)));
    lx = stepX(lx, rowValues(M, hy));
    ly = stepX(ly, colValues(M, hx).map(v => -v));
    const nx = norm(lx), ny = norm(ly);
    let diff = 0;
    for (let i = 0; i < m; i++) diff = Math.max(diff, Math.abs(nx[i] - x[i]));
    for (let j = 0; j < n; j++) diff = Math.max(diff, Math.abs(ny[j] - y[j]));
    x = nx; y = ny;
    if (diff < tol) break;
  }
  return { row: x, col: y, value: gameValue(M, x, y) };
}
