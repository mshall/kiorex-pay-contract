/**
 * Standard checkout action handling for product UIs and apps. A product renders the action; it never decides the payment outcome.
 * A redirect return is NOT proof of payment: after any return or app resume, call getIntent and trust only the server status.
 */
import { validateCheckoutAction, type CheckoutAction } from '../methods';
import type { PaymentIntentStatus } from '../domain';
import type { PaymentIntentView } from './types';

export type UiStep =
  | { kind: 'navigate'; url: string }
  | { kind: 'post_form'; url: string; fields: Record<string, string> }
  | { kind: 'start_sdk'; sdk: string; payload: Record<string, string> }
  | { kind: 'mount_embedded'; clientSecret: string; publicKey?: string; scriptUrl?: string }
  | { kind: 'show_qr'; content: string; isBankAppQr: boolean }
  | { kind: 'show_reference'; reference: string; amountMinor: number; currency: string; expiresAt?: string; instructions: { en: string; ar: string }; bank?: { beneficiaryLabel?: string; accountMasked?: string; bankName?: string } }
  | { kind: 'wait_terminal'; terminalId: string }
  | { kind: 'poll'; afterMs: number }
  | { kind: 'done' }
  | { kind: 'invalid'; errors: string[] };

export function planUiStep(action: CheckoutAction | undefined): UiStep {
  if (!action) return { kind: 'done' };
  const errors = validateCheckoutAction(action); if (errors.length) return { kind: 'invalid', errors };
  switch (action.type) {
    case 'redirect': return action.method === 'POST' ? { kind: 'post_form', url: action.url, fields: action.fields ?? {} } : { kind: 'navigate', url: action.url };
    case 'auth_challenge': return action.url ? { kind: 'navigate', url: action.url } : { kind: 'start_sdk', sdk: 'auth_challenge', payload: action.sdkPayload ?? {} };
    case 'mobile_sdk_init': return { kind: 'start_sdk', sdk: action.sdk, payload: action.payload };
    case 'embedded': return { kind: 'mount_embedded', clientSecret: action.clientSecret, ...(action.publicKey ? { publicKey: action.publicKey } : {}), ...(action.scriptUrl ? { scriptUrl: action.scriptUrl } : {}) };
    case 'qr': return { kind: 'show_qr', content: action.content, isBankAppQr: action.kind === 'PROVIDER' };
    case 'cash_reference': return { kind: 'show_reference', reference: action.reference, amountMinor: action.amountMinor, currency: action.currency, ...(action.expiresAt ? { expiresAt: action.expiresAt } : {}), instructions: action.instructions };
    case 'bank_transfer': return { kind: 'show_reference', reference: action.reference, amountMinor: action.amountMinor, currency: action.currency, ...(action.expiresAt ? { expiresAt: action.expiresAt } : {}), instructions: action.instructions, bank: { beneficiaryLabel: action.beneficiaryLabel, accountMasked: action.accountMasked, bankName: action.bankName } };
    case 'terminal': return { kind: 'wait_terminal', terminalId: action.terminalId };
    case 'pending': return { kind: 'poll', afterMs: action.pollAfterMs };
    case 'none': return { kind: 'done' };
  }
}

const FINAL: readonly PaymentIntentStatus[] = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CANCELED', 'FAILED'];
/** Whether the product may fulfil (book, release the order...). Only SUCCEEDED (or AUTHORIZED when the product captures at confirmation) counts. */
export function fulfilmentDecision(i: Pick<PaymentIntentView, 'status' | 'captureMode'>): 'FULFIL' | 'WAIT' | 'DO_NOT_FULFIL' {
  if (i.status === 'SUCCEEDED' || i.status === 'PARTIALLY_REFUNDED') return 'FULFIL';
  if (i.status === 'AUTHORIZED' && i.captureMode === 'MANUAL') return 'FULFIL';
  if (i.status === 'FAILED' || i.status === 'CANCELED' || i.status === 'REFUNDED') return 'DO_NOT_FULFIL';
  return 'WAIT'; // REQUIRES_*, PROCESSING, UNKNOWN: never fulfil, never fail the order yet
}
export const isFinalIntentStatus = (s: PaymentIntentStatus) => FINAL.includes(s);
/** After a redirect return or app resume: the only correct next step. */
export const onReturnFromProvider = () => ({ next: 'FETCH_INTENT_FROM_SERVER' as const, note: 'redirect parameters are not proof of payment' });
/** Polling backoff for WAIT states (bounded; the server also pushes events). */
export const nextPollDelayMs = (attempt: number, base = 2000, max = 30000) => Math.min(max, base * 2 ** Math.max(0, Math.min(attempt, 10)));
