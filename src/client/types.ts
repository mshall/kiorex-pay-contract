/**
 * Product payment API types (Kiorly Pay product API v1, served by the orchestration core in kiorex-platform, WS2).
 * Base: `/api/v1/kiorly-pay/v1` (the platform's global prefix `api/v1`, then `kiorly-pay/v1`). The OpenAPI lives in @kiorex/contracts
 * (openapi/kiorly-pay.v1.openapi.json). Products send method FAMILIES and a merchant reference; they never name a provider or hold provider credentials.
 */
import type { CheckoutAction, MethodFamily, Instructions } from '../methods';
import type { Money } from '../money';
import type { FailureClass } from '../failure';
import type { PaymentIntentStatus, RefundStatus } from '../domain';

export const KIORLY_PAY_API_BASE_PATH = '/api/v1/kiorly-pay/v1';
export const KIORLY_PAY_API_VERSION = 'v1';

/** `product` is optional: the product-key signature identifies the product (a different value is refused 403 MERCHANT_SCOPE). */
export interface MerchantRefInput { product?: string; orgId: string; merchantId?: string; branchId?: string }
/** Channels the API accepts (1.2.0: `front_desk` was never served; front-desk payments use `pos` or `web`). */
export type Channel = 'web' | 'ios' | 'android' | 'pos';
/** Ids accepted by the API (subject ids, customer refs, intent ids). */
export const PAY_API_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,120}$/;
export const SUBJECT_TYPE_PATTERN = /^[A-Za-z_]{2,40}$/;

/** Method families the API accepts today (1.1.0, aligned with kiorex-platform). */
export const SERVED_METHOD_FAMILIES = ['card', 'wallet', 'cash_reference', 'bank_transfer', 'qr', 'bnpl', 'pos'] as const satisfies readonly MethodFamily[];
export type ServedMethodFamily = (typeof SERVED_METHOD_FAMILIES)[number];
/** 1.0.0 callers may still pass `{ family }`; the client sends the plain family string. */
export type MethodInput = ServedMethodFamily | { family: ServedMethodFamily; brandHint?: string };

export interface AvailableMethodsQuery { orgId: string; country: string; currency: string; amountMinor: number; merchantId?: string }
export interface AvailableMethod {
  method: ServedMethodFamily;
  /** Catalogue ids whose scheme branding must be shown (Apple Pay, mada...); empty when none. */
  brandingRequired: string[];
}
export interface AvailableMethodsResponse { methods: AvailableMethod[] }

export interface CreatePaymentIntentRequest {
  merchantRef: MerchantRefInput;
  subject: { type: string; id: string };
  amount: Money;
  captureMode?: 'AUTO' | 'MANUAL';
  method?: MethodInput;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  channel?: Channel;
  returnUrl?: string;
  /** Non-medical labels only (never diagnoses, prescriptions or test names). */
  metadata?: Record<string, string>;
  /** Planned: not served yet (the server strips it today). */
  context?: 'DEPOSIT' | 'CLINIC_INVOICE' | 'HOME_VISIT' | 'FRONT_DESK' | 'SAAS_INVOICE' | 'ORDER' | 'OTHER';
  /** Planned: not served yet (the server strips it today). */
  customerRef?: string;
  /** Planned: not served yet (the server strips it today). */
  expiresAt?: string;
}
export interface PaymentIntentView {
  id: string;
  status: PaymentIntentStatus;
  amount: Money;
  refundedMinor: number;
  captureMode: 'AUTO' | 'MANUAL';
  subject: { type: string; id: string };
  method?: ServedMethodFamily | null;
  /** Served today: redirect, pending, none. */
  nextAction?: CheckoutAction | null;
  /** Attempt summary: no provider or account names. */
  attempts?: { seq: number; operation: string; state: string; failureClass?: FailureClass | null }[];
  createdAt: string;
  capturedMinor?: number;
  merchantRef?: MerchantRefInput;
  updatedAt?: string;
  lastFailure?: { failureClass: FailureClass; code?: string; message?: Instructions };
}
export interface ConfirmPaymentIntentRequest { orgId: string; method: MethodInput; channel?: Channel; country?: string }
export interface CaptureRequest { orgId: string; amountMinor?: number }
export interface CancelRequest { orgId: string }
export interface CreateRefundRequest { orgId: string; /** Absent = the full refundable amount. */ amountMinor?: number; reason: string }
export interface RefundView { id: string; paymentId: string; amountMinor: number; status: RefundStatus; currency?: string; reason?: string; createdAt?: string }
export interface SavedMethodView { id: string; family: MethodFamily; brand?: string; last4?: string; expiryMonth?: number; expiryYear?: number; status: 'ACTIVE' | 'REQUIRES_REAUTH' | 'EXPIRED' | 'REVOKED'; mitConsent: boolean }
export interface CreatePaymentLinkRequest extends Omit<CreatePaymentIntentRequest, 'returnUrl'> { singleUse?: boolean; ttlSeconds?: number; returnUrl?: string }
export interface PaymentLinkView { id: string; intentId: string; url: string; qr: { kind: 'PROVIDER' | 'LINK'; content: string }; expiresAt: string; status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'CANCELED' }

/** Error envelope of the product API. NO_ELIGIBLE_PROVIDER carries decisionId and per-candidate reasons (never account names). */
export interface PayApiErrorBody { code: string; message?: string; failureClass?: FailureClass; decisionId?: string; candidates?: { reasons: string[] }[]; details?: Record<string, unknown>; correlationId?: string }
/** The codes the served API returns, by HTTP status (401 also carries HMAC_* guard codes). Mirrors @kiorex/contracts 1.47.0. */
export const PAY_API_ERROR_CODES_BY_STATUS = {
  400: ['IDEMPOTENCY_KEY_REQUIRED', 'INVALID_AMOUNT', 'UNSUPPORTED_CURRENCY', 'INVALID_QUERY', 'REFUND_EXCEEDS_CAPTURE', 'PARTIAL_REFUND_NOT_SUPPORTED'],
  401: ['PRODUCT_KEY_REQUIRED', 'UNKNOWN_PRODUCT_KEY', 'NONCE_REUSED'],
  403: ['MERCHANT_SCOPE'],
  404: ['FEATURE_DISABLED', 'PAYMENT_NOT_FOUND', 'REFUND_NOT_FOUND'],
  409: ['IDEMPOTENCY_KEY_REUSED', 'NOT_AUTHORIZED', 'NOT_CANCELABLE', 'NOT_REFUNDABLE', 'DISPUTE_OPEN', 'PROVIDER_LIFECYCLE', 'ADAPTER_UNAVAILABLE', 'PROVIDER_ACCOUNT_UNKNOWN'],
  422: ['MERCHANT_NOT_CONFIGURED', 'MERCHANT_NOT_ACTIVE', 'NO_ELIGIBLE_PROVIDER'],
} as const;
export const PAY_API_ERROR_CODES = Object.values(PAY_API_ERROR_CODES_BY_STATUS).flat();
export type PayApiErrorCode = (typeof PAY_API_ERROR_CODES_BY_STATUS)[keyof typeof PAY_API_ERROR_CODES_BY_STATUS][number];
/** Idempotency-Key accepted by the API. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,120}$/;
