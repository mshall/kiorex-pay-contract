/**
 * Saved methods, tokens, CIT/MIT and mandates (mandate section 21, gap G4). Never PAN or CVV: a token reference points at the provider's vault.
 * Tokens are NOT portable across providers or provider accounts: switching requires controlled re-enrolment by the customer.
 */
export type TokenStatus = 'ACTIVE' | 'REQUIRES_REAUTH' | 'EXPIRED' | 'REVOKED';
export type Initiator = 'CIT' | 'MIT';
export type MitReason = 'RECURRING' | 'UNSCHEDULED' | 'INSTALMENT' | 'RESUBMISSION' | 'DELAYED_CHARGE' | 'NO_SHOW';
export interface ConsentRecord { capturedAt: string; channel: 'web' | 'ios' | 'android' | 'front_desk'; textVersion: string; scope: 'CIT_ONLY' | 'CIT_AND_MIT'; revokedAt?: string }
export interface MandateRef { id: string; providerMandateRef?: string; maxAmountMinor?: number; currency?: string; frequency?: 'ANY' | 'MONTHLY' | 'YEARLY' | 'PER_VISIT'; validUntil?: string }

export interface PaymentTokenReference {
  id: string;
  customerRef: string;
  merchantAccountId: string;
  providerId: string;
  providerAccountId: string;
  /** The provider's token id. Not a secret in the PCI sense but treated as sensitive: never logged (redaction masks `token`). */
  providerToken: string;
  methodId: string;
  brand?: string;
  last4?: string;
  expiryMonth?: number;
  expiryYear?: number;
  /** First CIT's network transaction id when the provider returns it (needed by schemes for MIT). */
  networkTransactionId?: string;
  status: TokenStatus;
  consent: ConsentRecord;
  mandate?: MandateRef;
}

export type TokenRefusal = 'TOKEN_NOT_ACTIVE' | 'TOKEN_EXPIRED' | 'NOT_PORTABLE_PROVIDER' | 'NOT_PORTABLE_ACCOUNT' | 'WRONG_MERCHANT' | 'CONSENT_REVOKED' | 'NO_MIT_CONSENT' | 'MANDATE_REQUIRED' | 'MANDATE_LIMIT' | 'MANDATE_EXPIRED';

/** Can this token be charged for this request? Every refusal is explicit; nothing is retried on another provider. */
export function canChargeToken(t: PaymentTokenReference, r: { providerId: string; providerAccountId: string; merchantAccountId: string; initiator: Initiator; mitReason?: MitReason; amountMinor: number; currency: string; now?: Date }): { ok: true } | { ok: false; reason: TokenRefusal } {
  const now = r.now ?? new Date();
  if (t.status !== 'ACTIVE') return { ok: false, reason: t.status === 'EXPIRED' ? 'TOKEN_EXPIRED' : 'TOKEN_NOT_ACTIVE' };
  if (t.expiryYear && t.expiryMonth) { const end = Date.UTC(t.expiryYear, t.expiryMonth, 1); if (now.getTime() >= end) return { ok: false, reason: 'TOKEN_EXPIRED' }; }
  if (t.providerId !== r.providerId) return { ok: false, reason: 'NOT_PORTABLE_PROVIDER' };
  if (t.providerAccountId !== r.providerAccountId) return { ok: false, reason: 'NOT_PORTABLE_ACCOUNT' };
  if (t.merchantAccountId !== r.merchantAccountId) return { ok: false, reason: 'WRONG_MERCHANT' };
  if (t.consent.revokedAt) return { ok: false, reason: 'CONSENT_REVOKED' };
  if (r.initiator === 'MIT') {
    if (t.consent.scope !== 'CIT_AND_MIT') return { ok: false, reason: 'NO_MIT_CONSENT' };
    if (r.mitReason === 'RECURRING' || r.mitReason === 'INSTALMENT') {
      if (!t.mandate) return { ok: false, reason: 'MANDATE_REQUIRED' };
      if (t.mandate.validUntil && now.toISOString() > t.mandate.validUntil) return { ok: false, reason: 'MANDATE_EXPIRED' };
      if (t.mandate.maxAmountMinor !== undefined && (r.amountMinor > t.mandate.maxAmountMinor || (t.mandate.currency && t.mandate.currency !== r.currency))) return { ok: false, reason: 'MANDATE_LIMIT' };
    }
  }
  return { ok: true };
}

/** When a merchant moves to another provider account, which saved methods need the customer to re-enrol (all of them, unless the same account). */
export function reEnrolmentPlan(tokens: readonly PaymentTokenReference[], target: { providerId: string; providerAccountId: string }): { keep: string[]; reEnrol: string[] } {
  const keep: string[] = []; const reEnrol: string[] = [];
  for (const t of tokens) { if (t.status !== 'ACTIVE') continue; (t.providerId === target.providerId && t.providerAccountId === target.providerAccountId ? keep : reEnrol).push(t.id); }
  return { keep, reEnrol };
}
