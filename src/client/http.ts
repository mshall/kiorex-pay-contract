/**
 * Thin signed HTTP client for the product payment API. Server-side use only (it holds the PRODUCT key secret, never a provider credential).
 * Signing reuses the platform's product-key HMAC from @kiorex/contracts: pass `signControlPlaneRequest` as `signer`, so the canonical string,
 * headers (X-Kiorex-Product-Key, X-Kiorly-Timestamp, X-Kiorly-Nonce, X-Kiorly-Signature) and nonce rules stay defined in exactly one place.
 * Every POST carries an Idempotency-Key (required by the API; the same key with a different body is refused 409 IDEMPOTENCY_KEY_REUSED).
 */
import type { MethodFamily } from '../methods';
import { KIORLY_PAY_API_BASE_PATH, type AvailableMethodsQuery, type AvailableMethodsResponse, type CaptureRequest, type ConfirmPaymentIntentRequest, type CreatePaymentIntentRequest, type CreatePaymentLinkRequest, type CreateRefundRequest, type PayApiErrorBody, type PaymentIntentView, type PaymentLinkView, type RefundView, type SavedMethodView } from './types';

/** Shape of `signControlPlaneRequest` from @kiorex/contracts (only what the client needs). */
export type ControlPlaneSigner = (input: { productKey: string; productSecret: string; method: string; path: string; body?: string; timestamp?: string | number; nonce?: string }) => { headers: Record<string, string> };
export type ClientFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export interface PayClientOptions {
  /** Origin of the Kiorex API, e.g. https://api.kiorex.example (the base path is appended). */
  baseUrl: string;
  productKey: string;
  productSecret: string;
  signer: ControlPlaneSigner;
  fetch?: ClientFetch;
  timeoutMs?: number;
  /** Generates idempotency keys when the caller gives none (callers SHOULD pass a key derived from their own operation id). */
  newKey?: () => string;
  basePath?: string;
}
export class PayApiError extends Error {
  constructor(readonly status: number, readonly body: PayApiErrorBody) { super(`${status} ${body.code}: ${body.message}`); this.name = 'PayApiError'; }
}
export interface CallOptions { idempotencyKey?: string; correlationId?: string }

const enc = encodeURIComponent;
export function createPayClient(o: PayClientOptions) {
  if (/(sk_live_|sk_test_|egy_sk_)/.test(`${o.productKey}${o.productSecret}`)) throw new Error('a provider secret key was passed to the product client; products never hold provider credentials');
  const f: ClientFetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const base = o.basePath ?? KIORLY_PAY_API_BASE_PATH;
  const newKey = o.newKey ?? (() => globalThis.crypto.randomUUID());
  async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, c: CallOptions = {}): Promise<T> {
    const fullPath = `${base}${path}`; const raw = body === undefined ? '' : JSON.stringify(body);
    const signed = o.signer({ productKey: o.productKey, productSecret: o.productSecret, method, path: fullPath.split('?')[0]!, body: raw });
    const headers: Record<string, string> = { accept: 'application/json', ...signed.headers, ...(raw ? { 'content-type': 'application/json' } : {}), ...(c.correlationId ? { 'x-correlation-id': c.correlationId } : {}), ...(method !== 'GET' ? { 'Idempotency-Key': c.idempotencyKey ?? newKey() } : {}) };
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), o.timeoutMs ?? 15000);
    try {
      const res = await f(`${o.baseUrl.replace(/\/+$/, '')}${fullPath}`, { method, headers, ...(raw ? { body: raw } : {}), signal: ac.signal });
      const text = await res.text(); const json = text ? JSON.parse(text) : undefined;
      if (res.status >= 400) throw new PayApiError(res.status, json && typeof json.code === 'string' ? json : { code: 'INTERNAL', message: `HTTP ${res.status}` });
      return json as T;
    } finally { clearTimeout(t); }
  }
  const q = (x: Record<string, string | number | undefined>) => Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => `${enc(k)}=${enc(String(v))}`).join('&');
  return {
    listMethods: (x: AvailableMethodsQuery) => call<AvailableMethodsResponse>('GET', `/methods?${q({ ...x })}`),
    createIntent: (x: CreatePaymentIntentRequest, c?: CallOptions) => call<PaymentIntentView>('POST', '/payment-intents', x, c),
    getIntent: (id: string) => call<PaymentIntentView>('GET', `/payment-intents/${enc(id)}`),
    confirmIntent: (id: string, x: ConfirmPaymentIntentRequest, c?: CallOptions) => call<PaymentIntentView>('POST', `/payment-intents/${enc(id)}/confirm`, x, c),
    captureIntent: (id: string, x: CaptureRequest = {}, c?: CallOptions) => call<PaymentIntentView>('POST', `/payment-intents/${enc(id)}/capture`, x, c),
    cancelIntent: (id: string, c?: CallOptions) => call<PaymentIntentView>('POST', `/payment-intents/${enc(id)}/cancel`, {}, c),
    createRefund: (intentId: string, x: CreateRefundRequest, c?: CallOptions) => call<RefundView>('POST', `/payment-intents/${enc(intentId)}/refunds`, x, c),
    getRefund: (id: string) => call<RefundView>('GET', `/refunds/${enc(id)}`),
    listSavedMethods: (customerRef: string, family?: MethodFamily) => call<{ items: SavedMethodView[] }>('GET', `/saved-methods?${q({ customerRef, family })}`),
    deleteSavedMethod: (id: string, c?: CallOptions) => call<SavedMethodView>('DELETE', `/saved-methods/${enc(id)}`, undefined, c),
    createPaymentLink: (x: CreatePaymentLinkRequest, c?: CallOptions) => call<PaymentLinkView>('POST', '/payment-links', x, c),
  };
}
export type PayClient = ReturnType<typeof createPayClient>;
