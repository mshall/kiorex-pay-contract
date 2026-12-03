/**
 * Failure classes (mandate section 15). Every provider error is normalised to exactly one class, and the class alone decides what the
 * orchestrator may do next. The rule that matters most: when the previous provider MAY have charged, never try another provider.
 *
 *   DEFINITIVE            the request was refused before any money moved (validation, configuration, auth to the provider). Fix and resubmit; failover allowed.
 *   RETRYABLE             the provider said "try again" and did NOT process the request (429, explicit retryable code). Same provider, same idempotency key.
 *   UNKNOWN               the request may or may not have been processed (timeout after send, reset, 5xx). Persist, inquire, await webhooks, reconcile. No failover.
 *   PENDING               accepted, outcome later (async rails, cash reference). Await webhook or inquiry. No failover.
 *   CUSTOMER_CANCEL       the payer abandoned or cancelled. A new attempt needs the payer.
 *   AUTH_REQUIRED         the payer must authenticate (3DS, wallet PIN, OTP). Present the challenge; do not retry.
 *   PROVIDER_UNAVAILABLE  the provider could not be reached and the request was NOT sent (connect refused, DNS, open circuit). Failover allowed.
 *   BUSINESS_REJECTION    the payment was processed and declined (insufficient funds, do-not-honour, risk). Do not retry blindly; failover only by policy.
 */
export type FailureClass = 'DEFINITIVE' | 'RETRYABLE' | 'UNKNOWN' | 'PENDING' | 'CUSTOMER_CANCEL' | 'AUTH_REQUIRED' | 'PROVIDER_UNAVAILABLE' | 'BUSINESS_REJECTION';
export const FAILURE_CLASSES: readonly FailureClass[] = ['DEFINITIVE', 'RETRYABLE', 'UNKNOWN', 'PENDING', 'CUSTOMER_CANCEL', 'AUTH_REQUIRED', 'PROVIDER_UNAVAILABLE', 'BUSINESS_REJECTION'];

export interface FailurePolicy {
  /** Money may have moved at the provider: never fail over, never mark failed without inquiry. */
  mayHaveCharged: boolean;
  /** The SAME provider may be called again with the SAME idempotency key. */
  retrySameProvider: boolean;
  /** Another provider may be tried for this payment. */
  failoverAllowed: boolean;
  /** The orchestrator must query the original provider (status inquiry) before any decision. */
  inquiryRequired: boolean;
}
export const FAILURE_POLICY: Readonly<Record<FailureClass, FailurePolicy>> = Object.freeze({
  DEFINITIVE: { mayHaveCharged: false, retrySameProvider: false, failoverAllowed: true, inquiryRequired: false },
  RETRYABLE: { mayHaveCharged: false, retrySameProvider: true, failoverAllowed: false, inquiryRequired: false },
  UNKNOWN: { mayHaveCharged: true, retrySameProvider: false, failoverAllowed: false, inquiryRequired: true },
  PENDING: { mayHaveCharged: true, retrySameProvider: false, failoverAllowed: false, inquiryRequired: true },
  CUSTOMER_CANCEL: { mayHaveCharged: false, retrySameProvider: false, failoverAllowed: false, inquiryRequired: false },
  AUTH_REQUIRED: { mayHaveCharged: false, retrySameProvider: false, failoverAllowed: false, inquiryRequired: false },
  PROVIDER_UNAVAILABLE: { mayHaveCharged: false, retrySameProvider: true, failoverAllowed: true, inquiryRequired: false },
  BUSINESS_REJECTION: { mayHaveCharged: false, retrySameProvider: false, failoverAllowed: false, inquiryRequired: false },
});
export const failurePolicy = (c: FailureClass): FailurePolicy => FAILURE_POLICY[c];

/** The normalised provider error. Messages never contain secrets or payer data: build them from codes, not from raw provider bodies. */
export class PayProviderError extends Error {
  readonly code = 'PAY_PROVIDER_ERROR';
  readonly failureClass: FailureClass;
  readonly providerId: string;
  readonly operation: string;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  readonly retryAfterMs?: number;
  constructor(i: { failureClass: FailureClass; providerId: string; operation: string; message: string; httpStatus?: number; providerCode?: string; retryAfterMs?: number; cause?: unknown }) {
    super(i.message, i.cause !== undefined ? { cause: i.cause } : undefined);
    this.name = 'PayProviderError';
    this.failureClass = i.failureClass; this.providerId = i.providerId; this.operation = i.operation;
    if (i.httpStatus !== undefined) this.httpStatus = i.httpStatus;
    if (i.providerCode !== undefined) this.providerCode = i.providerCode;
    if (i.retryAfterMs !== undefined) this.retryAfterMs = i.retryAfterMs;
  }
  get policy(): FailurePolicy { return FAILURE_POLICY[this.failureClass]; }
  toJSON() { return { name: this.name, code: this.code, failureClass: this.failureClass, providerId: this.providerId, operation: this.operation, httpStatus: this.httpStatus, providerCode: this.providerCode, message: this.message }; }
}

/** Where a transport failure happened. CONNECT = before the request left (safe); everything after send is UNKNOWN. */
export type NetworkPhase = 'CONNECT' | 'TIMEOUT' | 'RESET' | 'OTHER';

const CONNECT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'CERT_HAS_EXPIRED', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_TLS_CERT_ALTNAME_INVALID']);
/** Inspect a thrown fetch error: connect-phase codes are recognised on the error or its `cause` (undici puts them there). */
export function networkPhaseOf(err: unknown): NetworkPhase {
  const e = err as { name?: string; code?: string; cause?: { code?: string; name?: string } } | null;
  const code = e?.code ?? e?.cause?.code;
  if (code && CONNECT_CODES.has(code)) return 'CONNECT';
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError') return 'TIMEOUT';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE') return 'RESET';
  return 'OTHER';
}

/** HTTP status -> class, conservative: anything that could have been processed is UNKNOWN. Adapters refine with the provider's documented codes. */
export function classifyHttpStatus(status: number): FailureClass | null {
  if (status >= 200 && status < 300) return null;
  if (status === 402) return 'BUSINESS_REJECTION';
  if (status === 408 || status === 429) return 'RETRYABLE';
  if (status === 503) return 'RETRYABLE'; // the server refused the work; same provider with the same idempotency key (not a failover signal: it may be a partial outage)
  if (status >= 500) return 'UNKNOWN';
  if (status >= 400) return 'DEFINITIVE';
  return 'UNKNOWN'; // 1xx / 3xx answered to an API call: not understood, so never treated as safe
}

/**
 * Pure classification of anything thrown by or returned from a provider call (WS2 uses this to fill PaymentAttemptRecord.failureClass).
 * PayProviderError keeps its class; a status-bearing object is classified by status; a network error by phase; anything else is UNKNOWN (never DEFINITIVE by default).
 */
export function classifyFailure(err: unknown): FailureClass {
  if (err instanceof PayProviderError) return err.failureClass;
  const e = err as { failureClass?: unknown; httpStatus?: unknown; status?: unknown } | null;
  if (e && typeof e.failureClass === 'string' && (FAILURE_CLASSES as readonly string[]).includes(e.failureClass)) return e.failureClass as FailureClass;
  const st = typeof e?.httpStatus === 'number' ? e.httpStatus : typeof e?.status === 'number' ? e.status : undefined;
  if (st !== undefined) return classifyHttpStatus(st) ?? 'UNKNOWN';
  const phase = networkPhaseOf(err);
  return phase === 'CONNECT' ? 'PROVIDER_UNAVAILABLE' : 'UNKNOWN';
}

/** Decide whether the orchestrator may try another provider for this payment after a failure on the previous one. */
export function mayFailover(previous: FailureClass): boolean { return FAILURE_POLICY[previous].failoverAllowed; }
