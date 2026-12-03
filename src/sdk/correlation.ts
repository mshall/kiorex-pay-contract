/** Correlation ids travel from the product request through orchestration to every provider call, webhook and ledger posting. */
export const CORRELATION_HEADER = 'x-correlation-id';
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const OK = /^[A-Za-z0-9._:-]{8,128}$/;
/** Accept an incoming id only if it is well-formed (never echo arbitrary input into logs or provider headers). */
export const isCorrelationId = (v: unknown): v is string => typeof v === 'string' && OK.test(v);
export function newCorrelationId(random: () => string = () => globalThis.crypto.randomUUID()): string { return `kp-${random()}`; }
export function correlationFrom(headers: Record<string, unknown>, random?: () => string): string {
  const v = Object.entries(headers).find(([k]) => k.toLowerCase() === CORRELATION_HEADER)?.[1];
  const s = Array.isArray(v) ? v[0] : v;
  return isCorrelationId(s) ? s : newCorrelationId(random);
}
/** Deterministic, operation-scoped idempotency key: the same business operation always yields the same key (safe across process restarts). */
export function operationIdempotencyKey(parts: { operation: string; entityId: string; attempt?: number | string }): string {
  const k = `${parts.operation}:${parts.entityId}${parts.attempt !== undefined ? `:${parts.attempt}` : ''}`;
  if (k.length > 255) throw new RangeError('idempotency key too long');
  return k;
}
