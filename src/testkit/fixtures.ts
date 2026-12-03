/**
 * Deterministic fixtures: a fixed clock, a seeded PRNG, sequential ids and synthetic test credentials. The same seed always yields the same data,
 * so contract runs are reproducible in CI. Every credential here is a clearly fake test value (prefix `test_only_`), never a real key.
 */
import type { PayMode } from '../capabilities';
import type { ProviderCallContext } from '../ports';
import type { PaymentRequest } from '../ports';
import type { MethodFamily } from '../methods';

export interface FixedClock { now(): Date; advance(ms: number): void; set(iso: string): void; nowSeconds(): number }
export function fixedClock(iso = '2026-12-03T10:00:00.000Z'): FixedClock {
  let t = Date.parse(iso);
  return { now: () => new Date(t), advance: (ms) => { t += ms; }, set: (s) => { t = Date.parse(s); }, nowSeconds: () => Math.floor(t / 1000) };
}
/** mulberry32: small, fast, deterministic. Never used for anything security-related. */
export function seededRandom(seed = 42): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function sequentialIds(prefix = 'fx'): (kind?: string) => string { let n = 0; return (kind = 'id') => `${prefix}_${kind}_${String(++n).padStart(6, '0')}`; }

export const TEST_SECRET_PREFIX = 'test_only_';
export const testSecret = (name: string) => `${TEST_SECRET_PREFIX}${name.toLowerCase()}_0123456789abcdef`;

export function testContext(o: { providerAccountId?: string; mode?: PayMode; credentials?: Record<string, string>; config?: ProviderCallContext['config']; idempotencyKey?: string; correlationId?: string; clock?: FixedClock } = {}): ProviderCallContext {
  return {
    correlationId: o.correlationId ?? 'kp-test-correlation-0001',
    idempotencyKey: o.idempotencyKey ?? 'idem-test-0001',
    providerAccountId: o.providerAccountId ?? 'acct_test_eg_1',
    mode: o.mode ?? 'SIMULATED',
    credentials: o.credentials ?? {},
    config: o.config ?? {},
    ...(o.clock ? { now: () => o.clock!.now() } : {}),
  };
}
export function testPayment(o: { amountMinor: number; currency?: string; methodFamily?: MethodFamily; captureMode?: 'AUTO' | 'MANUAL'; paymentId?: string; attemptId?: string }): PaymentRequest {
  return {
    paymentId: o.paymentId ?? 'pay_test_0001', attemptId: o.attemptId ?? 'att_test_0001', amount: { amountMinor: o.amountMinor, currency: o.currency ?? 'EGP' },
    methodFamily: o.methodFamily ?? 'card', captureMode: o.captureMode ?? 'AUTO', returnUrl: 'https://return.test.invalid/done', notificationUrl: 'https://notify.test.invalid/hook', description: 'Kiorly test payment', locale: 'en',
  };
}
