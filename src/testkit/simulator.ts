/**
 * Webhook simulator: builds correctly signed provider webhooks (kxref, Paymob, Fawry, Stripe) from neutral facts, and derives the hostile
 * variants every receiver must survive: tampered body, wrong secret, stale timestamp, duplicate delivery and out-of-order sequences.
 * Signatures are computed with the same wire functions the receivers use, from documentation-derived formats (FIXTURE level, not vendor-verified).
 */
import { createHash } from 'node:crypto';
import { kxrefSignature, KXREF_SIGNATURE_HEADER } from '../reference/adapter';
import { paymobHmac } from '../psp-vendors/paymob';
import { fawryCallbackSignature } from '../psp-vendors/fawry';
import { stripeSignatureHeader } from '../psp-vendors/stripe';
import { toMajorString } from '../money';
import type { WebhookInput } from '../ports';
import type { PayEventType } from '../types';
import { seededRandom } from './fixtures';

export interface SimulatedWebhook extends WebhookInput { label: string }
export interface NeutralFacts { type: PayEventType; ref: string; paymentId: string; amountMinor: number; currency: string; eventId: string; refundRef?: string; occurredAtSeconds: number }

export function kxrefWebhook(secret: string, f: NeutralFacts): SimulatedWebhook {
  const rawBody = JSON.stringify({ id: f.eventId, type: f.type, created: f.occurredAtSeconds, data: { ref: f.ref, paymentId: f.paymentId, amountMinor: f.amountMinor, currency: f.currency, ...(f.refundRef ? { refundRef: f.refundRef } : {}) } });
  return { label: `kxref ${f.type}`, rawBody, headers: { [KXREF_SIGNATURE_HEADER]: kxrefSignature(secret, rawBody, f.occurredAtSeconds), 'content-type': 'application/json' } };
}

/** Paymob processed callback (TRANSACTION). `hmac` travels in the query string. */
export function paymobWebhook(hmacSecret: string, f: { transactionId: number; orderId: number; amountMinor: number; currency?: string; success: boolean; pending?: boolean; isAuth?: boolean; isCapture?: boolean; isRefunded?: boolean; isVoided?: boolean; createdAt?: string; pan?: string; subType?: string }): SimulatedWebhook {
  const obj = {
    id: f.transactionId, pending: f.pending ?? false, amount_cents: f.amountMinor, success: f.success, is_auth: f.isAuth ?? false, is_capture: f.isCapture ?? false, is_standalone_payment: true, is_voided: f.isVoided ?? false,
    is_refunded: f.isRefunded ?? false, is_3d_secure: true, integration_id: 1000001, has_parent_transaction: !!(f.isRefunded || f.isVoided), owner: 1, error_occured: false, currency: f.currency ?? 'EGP',
    created_at: f.createdAt ?? '2026-12-03T10:00:00.000000', order: { id: f.orderId, merchant_order_id: 'UNSIGNED-never-trusted' },
    source_data: { type: 'card', sub_type: f.subType ?? 'MasterCard', pan: f.pan ?? '2346' },
  };
  return { label: 'paymob TRANSACTION', rawBody: JSON.stringify({ type: 'TRANSACTION', obj }), headers: { 'content-type': 'application/json' }, query: { hmac: paymobHmac(hmacSecret, obj) } };
}

/** Fawry callback v2 (JSON, messageSignature in the body). */
export function fawryWebhook(secureKey: string, f: { fawryRefNumber: string; merchantRefNumber: string; amountMinor: number; orderStatus: 'PAID' | 'FAILED' | 'CANCELED' | 'EXPIRED' | 'REFUNDED' | 'PARTIAL_REFUNDED' | 'NEW'; paymentMethod?: string; refundAmountMinor?: number; paymentTime?: number }): SimulatedWebhook {
  const amt = toMajorString(f.amountMinor, 2);
  const b: Record<string, unknown> = { requestId: `req-${f.fawryRefNumber}`, fawryRefNumber: f.fawryRefNumber, merchantRefNumber: f.merchantRefNumber, customerMobile: '01000000000', customerMail: 'test@example.invalid', paymentAmount: Number(amt), orderAmount: Number(amt), fawryFees: 0, orderStatus: f.orderStatus, paymentMethod: f.paymentMethod ?? 'CARD', paymentTime: f.paymentTime ?? 1764756000000, paymentRefrenceNumber: '' , ...(f.refundAmountMinor !== undefined ? { refundAmount: Number(toMajorString(f.refundAmountMinor, 2)) } : {}) };
  b.messageSignature = fawryCallbackSignature(secureKey, b);
  return { label: `fawry ${f.orderStatus}`, rawBody: JSON.stringify(b), headers: { 'content-type': 'application/json' } };
}

/** Stripe event with a `Stripe-Signature` header. */
export function stripeWebhook(webhookSecret: string, event: { id: string; type: string; created: number; object: Record<string, unknown> }, t = event.created): SimulatedWebhook {
  const rawBody = JSON.stringify({ id: event.id, object: 'event', type: event.type, created: event.created, data: { object: event.object } });
  return { label: `stripe ${event.type}`, rawBody, headers: { 'stripe-signature': stripeSignatureHeader(webhookSecret, rawBody, t), 'content-type': 'application/json' } };
}

// ---- hostile variants -------------------------------------------------------------------------------------------------
/** Change one character of the body after signing (amount tamper). */
export function tamper(w: SimulatedWebhook): SimulatedWebhook {
  const rawBody = /\d/.test(w.rawBody) ? w.rawBody.replace(/(\d)(?!.*\d)/, (d) => String((Number(d) + 1) % 10)) : `${w.rawBody} `;
  return { ...w, label: `${w.label} (tampered)`, rawBody };
}
export const duplicate = (w: SimulatedWebhook, times = 2): SimulatedWebhook[] => Array.from({ length: times }, (_, i) => ({ ...w, label: `${w.label} (delivery ${i + 1})` }));
/** Deterministic shuffle (out-of-order delivery). */
export function outOfOrder<T>(xs: readonly T[], seed = 7): T[] {
  const r = seededRandom(seed); const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  if (a.length > 1 && a.every((x, i) => x === xs[i])) a.reverse();
  return a;
}
export const bodyDigest = (w: WebhookInput) => createHash('sha256').update(w.rawBody).digest('hex');
