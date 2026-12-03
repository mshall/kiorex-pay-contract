/**
 * HTTP transport for provider adapters: injected fetch (adapters never reach the network on their own), per-call timeout, auth headers,
 * correlation and idempotency headers, rate limiting, failure classification and SAFE retries only:
 *   - PROVIDER_UNAVAILABLE (the request never left) and RETRYABLE (the provider said it did not process it) may be retried;
 *   - a non-idempotent operation is retried only when it carries an idempotency key the provider honours;
 *   - UNKNOWN (timeout after send, reset, 5xx) is NEVER retried here: the orchestrator inquires and reconciles.
 * Every request and response passes through `onEvent` already redacted (observability hook; no secrets, no PANs).
 */
import { classifyHttpStatus, networkPhaseOf, PayProviderError, type FailureClass } from '../failure';
import type { AuthHeaders } from './auth';
import { CORRELATION_HEADER, IDEMPOTENCY_HEADER } from './correlation';
import type { RateLimiter } from './rate-limit';
import { redact, redactHeaders, redactString } from './redact';

export interface HttpResponseLike { ok: boolean; status: number; text(): Promise<string>; headers?: { get(name: string): string | null } }
export type HttpFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<HttpResponseLike>;

export interface TransportEvent {
  kind: 'request' | 'response' | 'error' | 'retry';
  providerId: string; operation: string; method: string; url: string; correlationId?: string; attempt: number;
  status?: number; durationMs?: number; failureClass?: FailureClass; headers?: Record<string, string>; body?: unknown;
}
export interface TransportOptions {
  providerId: string;
  baseUrl: string;
  fetch: HttpFetch;
  timeoutMs?: number;
  auth?: AuthHeaders;
  rateLimiter?: RateLimiter;
  retry?: { maxAttempts: number; baseDelayMs: number; maxDelayMs?: number };
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onEvent?: (e: TransportEvent) => void;
  /** Resolved credential values: scrubbed from anything passed to onEvent or put into error messages. */
  knownSecrets?: readonly string[];
  /** Provider-specific refinement of the HTTP status classification (documented error codes). Return null to keep the default. */
  classify?: (status: number, body: string) => FailureClass | null;
}
export interface TransportRequest {
  operation: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  rawBody?: string;
  /** True for reads and for operations the provider documents as idempotent by nature. */
  idempotent?: boolean;
  /** Sent as Idempotency-Key (or the provider header named in `idempotencyHeader`). Makes a non-idempotent call retryable. */
  idempotencyKey?: string;
  idempotencyHeader?: string;
  correlationId?: string;
  timeoutMs?: number;
}
export interface TransportResponse { status: number; text: string; json<T = unknown>(): T; headers: { get(name: string): string | null } }

export interface HttpTransport { request(r: TransportRequest): Promise<TransportResponse> }

const encodeForm = (f: Record<string, string>) => Object.entries(f).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

export function createHttpTransport(o: TransportOptions): HttpTransport {
  const now = o.now ?? (() => Date.now()); const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const retry = o.retry ?? { maxAttempts: 1, baseDelayMs: 0 };
  const scrub = { knownSecrets: o.knownSecrets ?? [] };
  const emit = (e: TransportEvent) => { try { o.onEvent?.(e); } catch { /* observability never breaks a payment */ } };

  return {
    async request(r) {
      const qs = r.query ? Object.entries(r.query).filter(([, v]) => v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&') : '';
      const url = `${o.baseUrl.replace(/\/+$/, '')}${r.path.startsWith('/') ? '' : '/'}${r.path}${qs ? `?${qs}` : ''}`;
      const body = r.json !== undefined ? JSON.stringify(r.json) : r.form ? encodeForm(r.form) : r.rawBody;
      const headers: Record<string, string> = {
        accept: 'application/json',
        ...(r.json !== undefined ? { 'content-type': 'application/json' } : r.form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...(r.correlationId ? { [CORRELATION_HEADER]: r.correlationId } : {}),
        ...(r.idempotencyKey ? { [r.idempotencyHeader ?? IDEMPOTENCY_HEADER]: r.idempotencyKey } : {}),
        ...(r.headers ?? {}),
        ...(o.auth ? o.auth({ method: r.method, path: r.path, body: body ?? '' }) : {}),
      };
      const canRetry = (c: FailureClass) => (c === 'PROVIDER_UNAVAILABLE' || c === 'RETRYABLE') && (r.idempotent === true || !!r.idempotencyKey);
      const safeUrl = redactString(url, scrub);
      for (let attempt = 1; ; attempt++) {
        if (o.rateLimiter) await o.rateLimiter.acquire();
        const started = now();
        emit({ kind: 'request', providerId: o.providerId, operation: r.operation, method: r.method, url: safeUrl, correlationId: r.correlationId, attempt, headers: redactHeaders(headers, scrub), body: body && r.json !== undefined ? redact(r.json, scrub) : undefined });
        const ac = new AbortController(); const timeout = r.timeoutMs ?? o.timeoutMs ?? 15000;
        const timer = setTimeout(() => ac.abort(), timeout);
        let failure: PayProviderError;
        try {
          const res = await o.fetch(url, { method: r.method, headers, ...(body !== undefined ? { body } : {}), signal: ac.signal });
          const text = await res.text();
          clearTimeout(timer);
          const durationMs = now() - started;
          const cls = res.status >= 200 && res.status < 300 ? null : (o.classify?.(res.status, text) ?? classifyHttpStatus(res.status));
          emit({ kind: 'response', providerId: o.providerId, operation: r.operation, method: r.method, url: safeUrl, correlationId: r.correlationId, attempt, status: res.status, durationMs, ...(cls ? { failureClass: cls } : {}) });
          const hdrs = res.headers ?? { get: () => null };
          if (!cls) return { status: res.status, text, headers: hdrs, json: <T>() => JSON.parse(text) as T };
          const ra = Number(hdrs.get('retry-after'));
          failure = new PayProviderError({ failureClass: cls, providerId: o.providerId, operation: r.operation, httpStatus: res.status, message: `${o.providerId} ${r.operation}: HTTP ${res.status}`, ...(Number.isFinite(ra) && ra > 0 ? { retryAfterMs: ra * 1000 } : {}) });
        } catch (err) {
          clearTimeout(timer);
          if (err instanceof PayProviderError) throw err;
          const phase = ac.signal.aborted ? 'TIMEOUT' : networkPhaseOf(err);
          const cls: FailureClass = phase === 'CONNECT' ? 'PROVIDER_UNAVAILABLE' : 'UNKNOWN';
          emit({ kind: 'error', providerId: o.providerId, operation: r.operation, method: r.method, url: safeUrl, correlationId: r.correlationId, attempt, durationMs: now() - started, failureClass: cls });
          failure = new PayProviderError({ failureClass: cls, providerId: o.providerId, operation: r.operation, message: `${o.providerId} ${r.operation}: network ${phase.toLowerCase()}` });
        }
        if (attempt >= retry.maxAttempts || !canRetry(failure.failureClass)) throw failure;
        const delay = Math.min(retry.maxDelayMs ?? 30000, Math.max(failure.retryAfterMs ?? 0, retry.baseDelayMs * 2 ** (attempt - 1)));
        emit({ kind: 'retry', providerId: o.providerId, operation: r.operation, method: r.method, url: safeUrl, correlationId: r.correlationId, attempt, failureClass: failure.failureClass, durationMs: delay });
        await sleep(delay);
      }
    },
  };
}
