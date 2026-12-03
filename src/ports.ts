/**
 * Capability-specific provider ports (mandate section 8). One small interface per capability; an adapter implements only what its provider
 * supports and declares the rest unsupported in its manifest. There is no oversized "PaymentProvider" interface.
 * Tax authority ports are NOT here (billing/tax owns them, WS3).
 *
 * Rules for every port:
 *  - Amounts are Money (integer minor units, ISO 4217). Never floats.
 *  - Every mutating call carries ctx.idempotencyKey; the adapter forwards it to the provider when the provider supports keys.
 *  - Failures are thrown as PayProviderError with a FailureClass (failure.ts), or returned as an OperationResult with outcome FAILED/UNKNOWN.
 *  - Nothing is decided from a frontend redirect: outcomes come from provider responses, verified webhooks or inquiries.
 *  - No payer medical data is sent: `description` is a neutral label, never a diagnosis, prescription or test name.
 */
import type { CapabilityId, PayMode } from './capabilities';
import type { DisputeStatus, PayoutStatus, ReconciliationLine, SettlementLine } from './domain';
import type { FailureClass } from './failure';
import type { CheckoutAction, Instructions, MethodFamily } from './methods';
import type { Money } from './money';
import type { Initiator, MitReason } from './recurring';
import type { PayEvent, PayPaymentState } from './types';
import type { ProviderManifest } from './manifest';

export interface ProviderCallContext {
  correlationId: string;
  /** Operation-level idempotency key (operationIdempotencyKey()). Same business operation, same key. */
  idempotencyKey: string;
  providerAccountId: string;
  merchantAccountId?: string;
  mode: PayMode;
  /** Resolved credentials for this provider account (values, resolved from secret references by the host at call time). Never logged. */
  credentials: Readonly<Record<string, string>>;
  /** Non-secret configuration for this provider account (integration ids, merchant codes, URLs). */
  config: Readonly<Record<string, string | number | boolean | readonly (string | number)[]>>;
  now?: () => Date;
}

export type OperationOutcome = 'SUCCEEDED' | 'PENDING' | 'REQUIRES_ACTION' | 'FAILED' | 'UNKNOWN';
export interface OperationResult {
  outcome: OperationOutcome;
  providerRef?: string;
  action?: CheckoutAction;
  failure?: { failureClass: FailureClass; providerCode?: string; message?: string };
}

export interface PaymentRequest {
  paymentId: string;
  attemptId: string;
  amount: Money;
  methodFamily: MethodFamily;
  methodId?: string;
  captureMode: 'AUTO' | 'MANUAL';
  returnUrl: string;
  notificationUrl: string;
  description?: string;
  locale?: 'en' | 'ar';
  /** Optional payer contact for providers that require it; minimal, never medical. */
  payer?: { email?: string; phone?: string; name?: string };
  expiresAt?: string;
}
export interface CheckoutSession { providerRef: string; action: CheckoutAction; expiresAt?: string }

// ---- acceptance and checkout ----------------------------------------------------------------------------------------
/** Generic acceptance: start a payment for any supported method family; the adapter picks the provider flow and returns the action. */
export interface AcceptancePort { createPayment(ctx: ProviderCallContext, r: PaymentRequest): Promise<OperationResult> }
export interface HostedCheckoutPort { createHostedCheckout(ctx: ProviderCallContext, r: PaymentRequest): Promise<CheckoutSession> }
export interface EmbeddedCheckoutPort { createEmbeddedSession(ctx: ProviderCallContext, r: PaymentRequest & { channel: 'web' | 'ios' | 'android' }): Promise<CheckoutSession> }
export interface AuthorizationPort { authorize(ctx: ProviderCallContext, r: PaymentRequest & { tokenRef?: string }): Promise<OperationResult> }
export interface CapturePort { capture(ctx: ProviderCallContext, r: { providerRef: string; paymentId: string; amount: Money; final?: boolean }): Promise<OperationResult> }
export interface VoidPort { void(ctx: ProviderCallContext, r: { providerRef: string; paymentId: string }): Promise<OperationResult> }
export interface ProviderPaymentStatus { state: PayPaymentState; amount?: Money; capturedMinor?: number; refundedMinor?: number; providerRef?: string; occurredAt?: string; failure?: { failureClass: FailureClass; providerCode?: string } }
export interface StatusInquiryPort { inquire(ctx: ProviderCallContext, r: { providerRef?: string; paymentId: string }): Promise<ProviderPaymentStatus> }
export interface RefundPort {
  refund(ctx: ProviderCallContext, r: { providerRef: string; paymentId: string; refundId: string; amount: Money; priorRefundedMinor: number; reason?: string }): Promise<OperationResult>;
  refundStatus?(ctx: ProviderCallContext, r: { providerRefundRef: string; refundId: string }): Promise<OperationResult>;
}

// ---- webhooks ---------------------------------------------------------------------------------------------------------
export interface WebhookInput { rawBody: string; headers: Record<string, unknown>; query?: Record<string, unknown>; receivedAt?: Date }
export type WebhookVerification =
  | { verified: true; events: PayEvent[]; /** Provider event ids for dedupe (stable per delivery). */ deliveryId?: string }
  | { verified: false; reason: 'BAD_SIGNATURE' | 'STALE_TIMESTAMP' | 'MALFORMED' | 'MISSING_SIGNATURE' | 'UNKNOWN_ACCOUNT' };
/** Verify first, parse second: an unverified body is never parsed into events. Acknowledge only after durable ingestion (host). */
export interface WebhookPort { verifyWebhook(ctx: Pick<ProviderCallContext, 'credentials' | 'config' | 'providerAccountId' | 'now'>, i: WebhookInput): WebhookVerification }

// ---- saved methods, tokens, recurring --------------------------------------------------------------------------------
export interface SavedMethodPort {
  /** Start enrolment (CIT with consent): returns an action the payer completes; the token arrives by webhook or on return + inquiry. */
  startEnrolment(ctx: ProviderCallContext, r: { customerRef: string; methodFamily: MethodFamily; returnUrl: string; notificationUrl: string; verifyAmount?: Money }): Promise<CheckoutSession>;
  detach(ctx: ProviderCallContext, r: { providerToken: string }): Promise<OperationResult>;
}
export interface TokenChargePort {
  chargeToken(ctx: ProviderCallContext, r: { paymentId: string; attemptId: string; providerToken: string; amount: Money; initiator: Initiator; mitReason?: MitReason; networkTransactionId?: string; mandateRef?: string; captureMode: 'AUTO' | 'MANUAL'; returnUrl?: string }): Promise<OperationResult>;
}
export interface RecurringPort {
  createMandate(ctx: ProviderCallContext, r: { customerRef: string; providerToken: string; maxAmount?: Money; frequency: 'MONTHLY' | 'YEARLY' | 'ANY'; validUntil?: string }): Promise<{ providerMandateRef: string }>;
  cancelMandate(ctx: ProviderCallContext, r: { providerMandateRef: string }): Promise<OperationResult>;
}

// ---- other acceptance rails -------------------------------------------------------------------------------------------
export interface PaymentLinkPort {
  createLink(ctx: ProviderCallContext, r: PaymentRequest & { singleUse: boolean }): Promise<{ providerRef: string; url: string; expiresAt?: string }>;
  expireLink(ctx: ProviderCallContext, r: { providerRef: string }): Promise<OperationResult>;
}
export interface WalletPort { createWalletPayment(ctx: ProviderCallContext, r: PaymentRequest & { walletId: string; /** Payer wallet msisdn when the rail needs it; never logged. */ msisdn?: string; walletToken?: string }): Promise<OperationResult> }
export interface CashReferencePort { createCashReference(ctx: ProviderCallContext, r: PaymentRequest): Promise<{ providerRef: string; reference: string; expiresAt: string; instructions: Instructions }> }
export interface BankTransferPort { createTransferInstructions(ctx: ProviderCallContext, r: PaymentRequest): Promise<{ providerRef: string; reference: string; beneficiaryLabel: string; accountMasked?: string; bankName?: string; expiresAt?: string; instructions: Instructions }> }
export interface QrPort { createQr(ctx: ProviderCallContext, r: PaymentRequest): Promise<{ providerRef: string; kind: 'PROVIDER'; payload: string; expiresAt?: string }> }
export interface BnplPort {
  checkEligibility?(ctx: ProviderCallContext, r: { amount: Money; customerRef?: string }): Promise<{ eligible: boolean; reason?: string }>;
  createBnplCheckout(ctx: ProviderCallContext, r: PaymentRequest & { planHint?: string }): Promise<CheckoutSession>;
}
export interface TerminalPort {
  pushToTerminal(ctx: ProviderCallContext, r: PaymentRequest & { terminalId: string }): Promise<OperationResult>;
  terminalStatus(ctx: ProviderCallContext, r: { providerRef: string }): Promise<ProviderPaymentStatus>;
  cancelOnTerminal(ctx: ProviderCallContext, r: { providerRef: string; terminalId: string }): Promise<OperationResult>;
}

// ---- money out, merchants, reports, disputes, health --------------------------------------------------------------------
export interface PayoutPort {
  /** Real payouts require explicit authorisation and regulatory approval (mandate section 22); hosts keep this behind maker-checker. */
  submitPayout(ctx: ProviderCallContext, r: { payoutId: string; amount: Money; beneficiaryRef: string; reference: string }): Promise<{ providerPayoutRef: string; status: PayoutStatus }>;
  payoutStatus(ctx: ProviderCallContext, r: { providerPayoutRef: string }): Promise<{ status: PayoutStatus; failureReason?: string }>;
}
export interface MerchantOnboardingPort {
  startOnboarding(ctx: ProviderCallContext, r: { merchantAccountId: string; legalName: string; country: string; returnUrl: string }): Promise<{ providerMerchantRef: string; action?: CheckoutAction }>;
  onboardingStatus(ctx: ProviderCallContext, r: { providerMerchantRef: string }): Promise<{ status: 'PENDING' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'RESTRICTED'; requirements?: string[] }>;
}
export interface SplitLeg { providerMerchantRef: string; amount: Money; role: 'MERCHANT' | 'PLATFORM_COMMISSION' }
/** Only where the provider documents split settlement and counsel approved the funds flow (G23); otherwise direct settlement plus commission invoicing. */
export interface MarketplaceSplitPort { createSplitPayment(ctx: ProviderCallContext, r: PaymentRequest & { legs: SplitLeg[] }): Promise<OperationResult> }
export interface SettlementReportPort {
  fetchSettlements?(ctx: ProviderCallContext, r: { from: string; to: string }): Promise<SettlementLine[]>;
  parseSettlementFile?(ctx: Pick<ProviderCallContext, 'providerAccountId' | 'config'>, content: string): { lines: SettlementLine[]; rejected: { row: number; reason: string }[] };
}
export interface ReconciliationReportPort {
  fetchTransactions?(ctx: ProviderCallContext, r: { from: string; to: string }): Promise<ReconciliationLine[]>;
  parseTransactionFile?(ctx: Pick<ProviderCallContext, 'providerAccountId' | 'config'>, content: string): { lines: ReconciliationLine[]; rejected: { row: number; reason: string }[] };
}
export interface DisputeView { providerDisputeRef: string; providerPaymentRef: string; amount: Money; status: DisputeStatus; reasonCode?: string; evidenceDueAt?: string }
export interface DisputePort {
  listDisputes?(ctx: ProviderCallContext, r: { since: string }): Promise<DisputeView[]>;
  submitEvidence?(ctx: ProviderCallContext, r: { providerDisputeRef: string; evidence: { kind: string; text?: string; fileRef?: string }[] }): Promise<OperationResult>;
  acceptDispute?(ctx: ProviderCallContext, r: { providerDisputeRef: string }): Promise<OperationResult>;
}
export interface HealthPort { health(ctx: ProviderCallContext): Promise<{ status: 'UP' | 'DEGRADED' | 'DOWN'; latencyMs?: number; checkedAt: string; detail?: string }> }

/** Capability id -> port interface. */
export interface CapabilityPorts {
  acceptance: AcceptancePort; hosted_checkout: HostedCheckoutPort; embedded_checkout: EmbeddedCheckoutPort; authorization: AuthorizationPort;
  capture: CapturePort; void: VoidPort; status_inquiry: StatusInquiryPort; refund: RefundPort; webhook: WebhookPort;
  saved_method: SavedMethodPort; token_charge: TokenChargePort; recurring: RecurringPort; payment_link: PaymentLinkPort; wallet: WalletPort;
  cash_reference: CashReferencePort; bank_transfer: BankTransferPort; payout: PayoutPort; merchant_onboarding: MerchantOnboardingPort;
  marketplace_split: MarketplaceSplitPort; settlement_report: SettlementReportPort; reconciliation_report: ReconciliationReportPort;
  dispute: DisputePort; terminal: TerminalPort; qr: QrPort; bnpl: BnplPort; health: HealthPort;
}
/** The method names each port must expose (used by the conformance check; optional methods are not listed). */
export const PORT_METHODS: Readonly<Record<CapabilityId, readonly string[]>> = Object.freeze({
  acceptance: ['createPayment'], hosted_checkout: ['createHostedCheckout'], embedded_checkout: ['createEmbeddedSession'], authorization: ['authorize'],
  capture: ['capture'], void: ['void'], status_inquiry: ['inquire'], refund: ['refund'], webhook: ['verifyWebhook'],
  saved_method: ['startEnrolment', 'detach'], token_charge: ['chargeToken'], recurring: ['createMandate', 'cancelMandate'], payment_link: ['createLink', 'expireLink'],
  wallet: ['createWalletPayment'], cash_reference: ['createCashReference'], bank_transfer: ['createTransferInstructions'], payout: ['submitPayout', 'payoutStatus'],
  merchant_onboarding: ['startOnboarding', 'onboardingStatus'], marketplace_split: ['createSplitPayment'], settlement_report: [], reconciliation_report: [],
  dispute: [], terminal: ['pushToTerminal', 'terminalStatus', 'cancelOnTerminal'], qr: ['createQr'], bnpl: ['createBnplCheckout'], health: ['health'],
});
/** Ports with only optional methods must implement at least one of these. */
export const PORT_ANY_OF: Readonly<Partial<Record<CapabilityId, readonly string[]>>> = Object.freeze({
  settlement_report: ['fetchSettlements', 'parseSettlementFile'],
  reconciliation_report: ['fetchTransactions', 'parseTransactionFile'],
  dispute: ['listDisputes', 'submitEvidence', 'acceptDispute'],
});

/** A provider adapter: its manifest and the ports it implements. */
export interface ProviderAdapter { readonly manifest: ProviderManifest; readonly ports: Partial<CapabilityPorts> }
export const portOf = <K extends CapabilityId>(a: ProviderAdapter, k: K): CapabilityPorts[K] | undefined => a.ports[k] as CapabilityPorts[K] | undefined;
