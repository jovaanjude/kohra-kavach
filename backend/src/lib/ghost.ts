/**
 * Ghost connections (Fog Theater Live mode) need an expiring token signed with
 * GHOST_SECRET. The secret stays in the Lambda; the site only ships a token.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const sign = (exp: string, secret: string) => createHmac('sha256', secret).update(`ghost.${exp}`).digest('hex');

export function mintGhostToken(secret: string, expiresAtS: number): string {
  const exp = String(Math.floor(expiresAtS));
  return `${exp}.${sign(exp, secret)}`;
}

export function verifyGhostToken(token: string, secret: string, nowMs: number): boolean {
  const m = /^(\d{10})\.([0-9a-f]{64})$/.exec(token);
  if (!m || !secret) return false;
  const valid = timingSafeEqual(Buffer.from(m[2]!, 'hex'), Buffer.from(sign(m[1]!, secret), 'hex'));
  return valid && Number(m[1]) * 1000 > nowMs;
}
