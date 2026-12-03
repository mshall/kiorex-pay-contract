/**
 * Capability ids (one per provider port) and the capability eligibility model (mandate section 11).
 * A capability is available to a product only when every eligibility layer required by the environment holds; the result explains what is missing.
 */
export const CAPABILITY_IDS = [
  'acceptance', 'hosted_checkout', 'embedded_checkout', 'authorization', 'capture', 'void', 'status_inquiry', 'refund', 'webhook',
  'saved_method', 'token_charge', 'recurring', 'payment_link', 'wallet', 'cash_reference', 'bank_transfer', 'payout', 'merchant_onboarding',
  'marketplace_split', 'settlement_report', 'reconciliation_report', 'dispute', 'terminal', 'qr', 'bnpl', 'health',
] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];
export const isCapabilityId = (v: unknown): v is CapabilityId => typeof v === 'string' && (CAPABILITY_IDS as readonly string[]).includes(v);

/** Ordered eligibility layers. */
export const ELIGIBILITY_LAYERS = ['IMPLEMENTED', 'DOCUMENTED', 'COUNTRY_AVAILABLE', 'MERCHANT_ENABLED', 'CONTRACT_APPROVED', 'SANDBOX_VERIFIED', 'PRODUCTION_APPROVED', 'OPERATIONAL'] as const;
export type EligibilityLayer = (typeof ELIGIBILITY_LAYERS)[number];

export type PayMode = 'SIMULATED' | 'SANDBOX' | 'LIVE';
/** Which layers each mode requires. SIMULATED runs against the synthetic reference only; LIVE requires everything. */
export const REQUIRED_LAYERS: Readonly<Record<PayMode, readonly EligibilityLayer[]>> = Object.freeze({
  SIMULATED: ['IMPLEMENTED'],
  SANDBOX: ['IMPLEMENTED', 'DOCUMENTED', 'COUNTRY_AVAILABLE', 'MERCHANT_ENABLED', 'OPERATIONAL'],
  LIVE: ELIGIBILITY_LAYERS,
});

/** Facts about one capability of one provider account for one market/method/currency. `true` only with evidence; absent = false. */
export type CapabilityFacts = Partial<Record<EligibilityLayer, boolean>>;
export interface CapabilityEligibility { capability: CapabilityId; mode: PayMode; available: boolean; missing: EligibilityLayer[] }
export function evaluateCapability(capability: CapabilityId, facts: CapabilityFacts, mode: PayMode): CapabilityEligibility {
  const missing = REQUIRED_LAYERS[mode].filter((l) => facts[l] !== true);
  return { capability, mode, available: missing.length === 0, missing };
}

/** Evidence labels used across the programme (tracker and manifests). SANDBOX_VERIFIED only after a real external sandbox interaction. */
export const EVIDENCE_LABELS = ['VERIFIED_IMPLEMENTED', 'PARTIALLY_IMPLEMENTED', 'FIXTURE_TESTED', 'SIMULATED', 'SANDBOX_VERIFIED', 'PRODUCTION_VERIFIED', 'BLOCKED_EXTERNAL', 'NOT_IMPLEMENTED', 'UNSUPPORTED'] as const;
export type EvidenceLabel = (typeof EVIDENCE_LABELS)[number];

/** Thrown for any capability an adapter or account does not support: fail safely and clearly. */
export class CapabilityUnavailableError extends Error {
  readonly code = 'PAY_CAPABILITY_UNAVAILABLE';
  constructor(readonly capability: string, readonly reason: string, readonly missing: readonly string[] = []) { super(`capability ${capability} unavailable: ${reason}`); this.name = 'CapabilityUnavailableError'; }
}
