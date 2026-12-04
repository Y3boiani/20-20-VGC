/**
 * Share links. A team travels as its Showdown paste, base64url-encoded in the URL fragment, so it
 * never reaches the server. A review turn link is just the replay id, the side and the turn.
 */
import { exportTeam, importTeam, type TeamSet } from './team/paste';

function toB64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): string {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

/** Fragment for a team: "team=<base64url paste>". */
export function teamFragment(team: TeamSet[]): string {
  return `team=${toB64Url(exportTeam(team))}`;
}

/** The team in a "#team=..." fragment, or null if there isn't a readable one. */
export function teamFromFragment(hash: string): TeamSet[] | null {
  const m = /(?:^#?|&)team=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return null;
  try {
    const team = importTeam(fromB64Url(m[1]));
    return team.length ? team.slice(0, 6) : null;
  } catch { return null; }
}

export function teamLink(origin: string, team: TeamSet[], format: string): string {
  return `${origin}/builder?format=${encodeURIComponent(format)}#${teamFragment(team)}`;
}

export function turnLink(origin: string, replayId: string, side: string, turn: number): string {
  return `${origin}/replay?r=${encodeURIComponent(replayId)}&side=${side}#turn-${turn}`;
}
