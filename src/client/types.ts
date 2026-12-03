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

export interface MerchantRefInput { product: string; orgId: string; merchantId?: string; branchId?: string }
export type Channel = 'web' | 'ios' | 'android' | 'pos' | 'front_desk';

export interface AvailableMethodsQuery { country: string; currency: string; amountMinor: number; product: string; orgId: string; merchantId?: string; channel: Channel; purpose?: string }
export interface AvailableMethod {
  family: MethodFamily;
  /** Catalogue ids offered inside the family (card.visa, wallet.vodafone_cash...). */
  methodIds: string[];
  label: Instructions;
  /** Present only when the scheme requires branding (Apple Pay, mada...). */
  brandingRequired: boolean;
  supportsSaving: boolean;
  supportsManualCapture: boolean;
}
export interface AvailableMethodsResponse { methods: AvailableMethod[]; /** Families requested but unavailable, with the reason (fail clearly). */ unavailable: { family: MethodFamily; reason: string }[] }

export interface CreatePaymentIntentRequest {
  merchantRef: MerchantRefInput;
  subject: { type: string; id: string };
  amount: Money;
  captureMode?: 'AUTO' | 'MANUAL';
  context?: 'DEPOSIT' | 'CLINIC_INVOICE' | 'HOME_VISIT' | 'FRONT_DESK' | 'SAAS_INVOICE' | 'ORDER' | 'OTHER';
  method?: { family: MethodFamily; brandHint?: string };
  customerRef?: string;
  returnUrl: string;
  /** Non-medical labels only (never diagnoses, prescriptions or test names). */
  metadata?: Record<string, string>;
  expiresAt?: string;
}
export interface PaymentIntentView {
  id: string;
  status: PaymentIntentStatus;
  amount: Money;
  capturedMinor: number;
  refundedMinor: number;
  captureMode: 'AUTO' | 'MANUAL';
  merchantRef: MerchantRefInput;
  subject: { type: string; id: string };
  method?: { family: MethodFamily; methodId?: string; brand?: string; last4?: string };
  nextAction?: CheckoutAction;
  lastFailure?: { failureClass: FailureClass; code?: string; message?: Instructions };
  createdAt: string;
  updatedAt: string;
}
export interface ConfirmPaymentIntentRequest { method: { family: MethodFamily; brandHint?: string }; savedMethodId?: string; channel: Channel; saveMethod?: boolean }
export interface CaptureRequest { amountMinor?: number }
export interface CreateRefundRequest { amountMinor: number; reason: 'REQUESTED_BY_CUSTOMER' | 'DUPLICATE' | 'CANCELLED_SERVICE' | 'PARTIAL_SERVICE' | 'OTHER'; note?: string }
export interface RefundView { id: string; intentId: string; status: RefundStatus; amount: Money; reason: string; createdAt: string; updatedAt: string }
export interface SavedMethodView { id: string; family: MethodFamily; brand?: string; last4?: string; expiryMonth?: number; expiryYear?: number; status: 'ACTIVE' | 'REQUIRES_REAUTH' | 'EXPIRED' | 'REVOKED'; mitConsent: boolean }
export interface CreatePaymentLinkRequest extends Omit<CreatePaymentIntentRequest, 'returnUrl'> { singleUse?: boolean; ttlSeconds?: number; returnUrl?: string }
export interface PaymentLinkView { id: string; intentId: string; url: string; qr: { kind: 'PROVIDER' | 'LINK'; content: string }; expiresAt: string; status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'CANCELED' }

/** Error envelope of the product API. */
export interface PayApiErrorBody { code: string; message: string; failureClass?: FailureClass; details?: Record<string, unknown>; correlationId?: string }
export const PAY_API_ERROR_CODES = ['VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'IDEMPOTENCY_KEY_REUSED', 'INVALID_STATE', 'METHOD_UNAVAILABLE', 'AMOUNT_EXCEEDS_REFUNDABLE', 'CURRENCY_NOT_SUPPORTED', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED', 'INTERNAL'] as const;
export type PayApiErrorCode = (typeof PAY_API_ERROR_CODES)[number];
