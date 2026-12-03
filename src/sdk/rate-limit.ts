/** Token-bucket rate limiter per provider (or per provider account). Clock and sleep are injected so tests are deterministic. */
export interface RateLimiter { tryTake(n?: number): { ok: true } | { ok: false; waitMs: number }; acquire(n?: number): Promise<void> }
export function createTokenBucket(o: { capacity: number; refillPerSecond: number; now?: () => number; sleep?: (ms: number) => Promise<void> }): RateLimiter {
  if (!(o.capacity > 0) || !(o.refillPerSecond > 0)) throw new RangeError('capacity and refillPerSecond must be > 0');
  const now = o.now ?? (() => Date.now()); const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let tokens = o.capacity; let last = now();
  const refill = () => { const t = now(); tokens = Math.min(o.capacity, tokens + ((t - last) / 1000) * o.refillPerSecond); last = t; };
  const tryTake = (n = 1) => { refill(); if (tokens >= n) { tokens -= n; return { ok: true as const }; } return { ok: false as const, waitMs: Math.ceil(((n - tokens) / o.refillPerSecond) * 1000) }; };
  return {
    tryTake,
    async acquire(n = 1) { for (let i = 0; i < 1000; i++) { const r = tryTake(n); if (r.ok) return; await sleep(r.waitMs); } throw new Error('rate limiter: could not acquire'); },
  };
}
