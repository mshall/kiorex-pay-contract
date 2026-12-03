/**
 * Webhook signature verification building blocks: constant-time HMAC compare, several active secrets (rotation), timestamp tolerance,
 * replay protection by event id. Vendor modules (psp-vendors) build the exact signed string; these helpers do the rest.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type SigEncoding = 'hex' | 'base64' | 'base64url';
export const hmacDigest = (secret: string, data: string, algo: 'sha256' | 'sha512' = 'sha256', enc: SigEncoding = 'hex') => createHmac(algo, secret).update(data, 'utf8').digest(enc);
export function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** True if `given` matches the HMAC of `data` under ANY of `secrets` (secret rotation). Hex comparison is case-insensitive. */
export function verifyHmac(o: { secrets: readonly string[]; data: string; given: string; algo?: 'sha256' | 'sha512'; encoding?: SigEncoding }): boolean {
  if (!o.given) return false;
  const enc = o.encoding ?? 'hex'; const given = enc === 'hex' ? o.given.toLowerCase() : o.given;
  let ok = false;
  for (const s of o.secrets) if (s && constantTimeEqual(given, hmacDigest(s, o.data, o.algo, enc))) ok = true; // no early exit: same work per secret
  return ok;
}
export function timestampWithin(tsSeconds: number, toleranceSeconds: number, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  return Number.isFinite(tsSeconds) && Math.abs(nowSeconds - tsSeconds) <= toleranceSeconds;
}
/** Replay protection: the host implements `firstSeen` with a durable unique insert (webhook inbox); returns true only the first time. */
export interface ReplayGuard { firstSeen(key: string, ttlSeconds: number): Promise<boolean> }
export function memoryReplayGuard(now: () => number = () => Date.now()): ReplayGuard & { size(): number } {
  const m = new Map<string, number>();
  return {
    async firstSeen(key, ttl) { const t = now(); for (const [k, exp] of m) if (exp <= t) m.delete(k); if (m.has(key)) return false; m.set(key, t + ttl * 1000); return true; },
    size: () => m.size,
  };
}
/** Header lookup that ignores case and arrays (Node gives string | string[]). */
export function headerValue(headers: Record<string, unknown>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === lower) { const x = Array.isArray(v) ? v[0] : v; return typeof x === 'string' ? x : x === undefined || x === null ? undefined : String(x); }
  return undefined;
}
