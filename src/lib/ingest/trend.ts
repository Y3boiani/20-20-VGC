/**
 * Trends that respect sample size. A usage share is k teams out of n; across days (or months) we
 * fit a weighted straight line to the shares, weighting each point by how many teams it rests on,
 * and call a Pokémon rising or falling only when the slope is at least two standard errors from
 * zero. That stops a 3-game day from making headlines. `smooth` gives an exponentially weighted
 * share for display.
 */
export interface Point { n: number; k: number }

export interface Trend {
  /** Change in share per step (a day or a month). */
  slope: number;
  /** Standard error of the slope. */
  se: number;
  /** slope / se. */
  z: number;
  direction: 'rising' | 'falling' | 'steady';
}

export function trendOf(points: Point[], zMin = 2): Trend {
  const pts = points.map((p, t) => ({ t, n: p.n, y: p.n ? p.k / p.n : 0 })).filter(p => p.n > 0);
  if (pts.length < 2) return { slope: 0, se: Infinity, z: 0, direction: 'steady' };
  // Overall share for the binomial variance (avoids zero variance on 0% or 100% days).
  const N = pts.reduce((a, p) => a + p.n, 0);
  const pbar = pts.reduce((a, p) => a + p.y * p.n, 0) / N;
  const v = Math.max(pbar * (1 - pbar), 1e-4);
  const w = pts.map(p => p.n / v);
  const W = w.reduce((a, b) => a + b, 0);
  const tbar = pts.reduce((a, p, i) => a + w[i] * p.t, 0) / W;
  const ybar = pts.reduce((a, p, i) => a + w[i] * p.y, 0) / W;
  const sxx = pts.reduce((a, p, i) => a + w[i] * (p.t - tbar) ** 2, 0);
  if (sxx === 0) return { slope: 0, se: Infinity, z: 0, direction: 'steady' };
  const slope = pts.reduce((a, p, i) => a + w[i] * (p.t - tbar) * (p.y - ybar), 0) / sxx;
  const se = Math.sqrt(1 / sxx);
  const z = slope / se;
  return { slope, se, z, direction: z >= zMin ? 'rising' : z <= -zMin ? 'falling' : 'steady' };
}

/** Exponentially weighted share per point (alpha = weight of the newest day), for sparklines. */
export function smooth(points: Point[], alpha = 0.35): Array<number | null> {
  let k = 0, n = 0;
  return points.map(p => {
    k = (1 - alpha) * k + alpha * p.k;
    n = (1 - alpha) * n + alpha * p.n;
    return p.n || n ? (n ? k / n : null) : null;
  });
}
