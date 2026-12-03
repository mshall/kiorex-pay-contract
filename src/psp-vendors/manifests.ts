/**
 * Manifests of the vendor wire formats held in this package. They describe what the wire code covers and how far it is evidenced:
 * FIXTURE_TESTED = tested against documentation-derived fixtures and independently recomputed signatures, never against the vendor.
 * No vendor has been called from any environment; nothing here is SANDBOX_VERIFIED. The executing adapters live in the orchestration core (WS2),
 * which may narrow (never widen) these declarations.
 */
import { fillUnsupported, MANIFEST_SCHEMA_VERSION, type ManifestCapability, type ProviderManifest } from '../manifest';

const NOT_WIRED = 'no wire code in pay-contract yet; add it from the official docs before declaring it';
const cap = (id: ManifestCapability['id'], notes?: string, extra: Partial<ManifestCapability> = {}): ManifestCapability => ({ id, evidence: 'FIXTURE_TESTED', ...(notes ? { notes } : {}), ...extra });

const paymobCaps: ManifestCapability[] = [
  cap('hosted_checkout', 'Intention API + unified checkout page (card typed on Paymob, SAQ-A)'),
  cap('webhook', 'processed callback, HMAC-SHA512 over the documented field list; merchant_order_id is unsigned and never trusted'),
  cap('refund', 'void_refund/refund with the original transaction id from transaction_inquiry'),
  cap('status_inquiry', 'transaction_inquiry parsed to a neutral status'),
  cap('capture', 'auth integrations only; NEEDS_VERIFY on the first sandbox run'),
  cap('void', 'NEEDS_VERIFY on the first sandbox run'),
];
export const PAYMOB_MANIFEST: ProviderManifest = {
  schemaVersion: MANIFEST_SCHEMA_VERSION, providerId: 'paymob', displayName: 'Paymob Accept', adapterVersion: '1.0.0', contractRange: '^1',
  supportedApiVersions: ['intention-v1', 'acceptance-legacy'], countries: ['EG'], currencies: ['EGP'],
  methods: ['card.visa', 'card.mastercard', 'card.meeza', 'wallet.vodafone_cash', 'wallet.orange_cash', 'wallet.etisalat_cash', 'wallet.we_pay'],
  capabilities: paymobCaps,
  unsupported: fillUnsupported(paymobCaps, {
    token_charge: 'saved-card charging not wired (G4): needs the official token API review and a sandbox run',
    wallet: 'wallets are integration ids of the hosted checkout (see wallet.ts WalletAdapter), not a separate wire flow',
    payout: 'no payout API in scope; regulatory approval required (G3)',
    dispute: 'Paymob dispute interface not verified (mandate section 33): manual ingestion',
  }, NOT_WIRED),
  merchantModels: ['MERCHANT_OWNED_ACCOUNT', 'PLATFORM_ACCOUNT'], businessModels: ['STANDALONE', 'MARKETPLACE', 'SAAS_BILLING'],
  requiredCredentials: [
    { name: 'PAYMOB_SECRET_KEY', kind: 'secret_key', description: 'server secret key (egy_sk_...)' },
    { name: 'PAYMOB_PUBLIC_KEY', kind: 'public_key', description: 'checkout public key (egy_pk_...)', publicSafe: true },
    { name: 'PAYMOB_HMAC_SECRET', kind: 'hmac_secret', description: 'Dashboard > Settings > HMAC' },
  ],
  requiredConfiguration: [
    { name: 'PAYMOB_API_URL', type: 'url', required: false, description: 'default https://accept.paymob.com' },
    { name: 'PAYMOB_INTEGRATION_IDS', type: 'number[]', required: true, description: 'card / wallet integration ids (auto capture)' },
    { name: 'PAYMOB_AUTH_INTEGRATION_IDS', type: 'number[]', required: false, description: 'auth-only card integrations for captureMode MANUAL' },
  ],
  webhooks: { signatureScheme: 'paymob-hmac-sha512-query', replayProtection: 'EVENT_ID', events: [
    { providerEvent: 'TRANSACTION success', mapsTo: ['payment.captured', 'payment.authorized'] },
    { providerEvent: 'TRANSACTION failure', mapsTo: ['payment.failed'] },
    { providerEvent: 'TRANSACTION refund', mapsTo: ['refund.settled', 'refund.failed'] },
    { providerEvent: 'TRANSACTION void', mapsTo: ['payment.voided'] },
  ] },
  idempotency: { hosted_checkout: 'NATURAL_KEY', refund: 'NONE', capture: 'NONE', void: 'NONE' },
  retryRestrictions: [{ operation: 'refund', rule: 'no idempotency key: never retry after a timeout; inquire the transaction first' }],
  settlement: { model: 'PROVIDER_SETTLES_MERCHANT', currencies: ['EGP'], reportFormats: ['dashboard-export'] },
  tokenPortability: 'NONE',
  sandbox: { available: true, limits: ['test integration ids and test cards only'], docsUrl: 'https://developers.paymob.com' },
  prerequisites: [{ kind: 'COMPANY_REGISTRATION', text: 'merchant account for the legal entity' }, { kind: 'COMMERCIAL', text: 'signed merchant agreement' }],
  docs: [{ url: 'https://developers.paymob.com', title: 'Paymob developer documentation' }],
};

const fawryCaps: ManifestCapability[] = [
  cap('hosted_checkout', 'FawryPay plugin charge request (signed redirect)'),
  cap('webhook', 'callback v2 messageSignature (sha256); refundAmount is unsigned and trusted only when <= the signed paymentAmount'),
  cap('refund', 'payments/refund with signature'),
  cap('status_inquiry', 'payments/status/v2 with signature'),
  cap('token_charge', 'hosted-fields card token charge, CIT only; signature order NEEDS_VERIFY on the first sandbox run'),
];
export const FAWRY_MANIFEST: ProviderManifest = {
  schemaVersion: MANIFEST_SCHEMA_VERSION, providerId: 'fawry', displayName: 'FawryPay', adapterVersion: '1.0.0', contractRange: '^1',
  supportedApiVersions: ['ECommerceWeb-v2'], countries: ['EG'], currencies: ['EGP'],
  methods: ['card.visa', 'card.mastercard', 'card.meeza', 'cash_reference.fawry', 'wallet.vodafone_cash'],
  capabilities: fawryCaps,
  unsupported: fillUnsupported(fawryCaps, {
    cash_reference: 'reference creation outside the hosted page not wired; needs the official PAYATFAWRY docs review',
    capture: 'Fawry charges are captured on payment', void: 'no void wire code', payout: 'not in scope; regulatory approval required (G3)',
    dispute: 'Fawry dispute interface not verified (mandate section 33): manual ingestion',
  }, NOT_WIRED),
  merchantModels: ['MERCHANT_OWNED_ACCOUNT', 'PLATFORM_ACCOUNT'], businessModels: ['STANDALONE', 'MARKETPLACE', 'SAAS_BILLING'],
  requiredCredentials: [{ name: 'FAWRY_SECURE_KEY', kind: 'hmac_secret', description: 'merchant secure key used in every signature' }],
  requiredConfiguration: [
    { name: 'FAWRY_API_URL', type: 'url', required: false, description: 'default https://www.atfawry.com; staging https://atfawry.fawrystaging.com' },
    { name: 'FAWRY_MERCHANT_CODE', type: 'string', required: true, description: 'merchant code' },
  ],
  webhooks: { signatureScheme: 'fawry-sha256-message-signature', replayProtection: 'EVENT_ID', events: [
    { providerEvent: 'PAID', mapsTo: ['payment.captured'] }, { providerEvent: 'FAILED|CANCELED|EXPIRED', mapsTo: ['payment.failed'] }, { providerEvent: 'REFUNDED|PARTIAL_REFUNDED', mapsTo: ['refund.settled'] },
  ] },
  idempotency: { hosted_checkout: 'NATURAL_KEY', refund: 'NONE', token_charge: 'NATURAL_KEY' },
  retryRestrictions: [{ operation: 'refund', rule: 'no idempotency key: never retry after a timeout; check status first' }],
  settlement: { model: 'PROVIDER_SETTLES_MERCHANT', currencies: ['EGP'], reportFormats: ['dashboard-export'] },
  tokenPortability: 'NONE',
  sandbox: { available: true, limits: ['staging host; test cards'], docsUrl: 'https://developer.fawrystaging.com' },
  prerequisites: [{ kind: 'COMPANY_REGISTRATION', text: 'merchant account for the legal entity' }],
  docs: [{ url: 'https://developer.fawrystaging.com', title: 'FawryPay developer documentation' }],
};

const stripeCaps: ManifestCapability[] = [
  cap('hosted_checkout', 'Checkout Sessions (form encoded), Idempotency-Key supported'),
  cap('webhook', 'Stripe-Signature t=,v1= HMAC-SHA256, 300 s tolerance, multiple v1 during rotation'),
  cap('refund', 'POST /v1/refunds with Idempotency-Key'),
  cap('capture', 'payment_intents capture'),
  cap('void', 'payment_intents cancel'),
  cap('status_inquiry', 'checkout session with expanded payment_intent'),
];
export const STRIPE_MANIFEST: ProviderManifest = {
  schemaVersion: MANIFEST_SCHEMA_VERSION, providerId: 'stripe', displayName: 'Stripe', adapterVersion: '1.0.0', contractRange: '^1',
  supportedApiVersions: ['2024-06-20'], countries: ['AE', 'GB', 'US'], currencies: ['AED', 'GBP', 'USD', 'EUR'],
  methods: ['card.visa', 'card.mastercard', 'card.amex', 'wallet.apple_pay', 'wallet.google_pay'],
  capabilities: stripeCaps,
  unsupported: fillUnsupported(stripeCaps, {
    dispute: 'dispute events are parsed from webhooks; the evidence API port is not wired',
    payout: 'Connect payouts not in scope; funds flow needs counsel (G23)',
    marketplace_split: 'Connect not in scope; funds flow needs counsel (G23)',
  }, NOT_WIRED),
  merchantModels: ['MERCHANT_OWNED_ACCOUNT', 'PLATFORM_ACCOUNT'], businessModels: ['STANDALONE', 'SAAS_BILLING'],
  requiredCredentials: [
    { name: 'STRIPE_SECRET_KEY', kind: 'secret_key', description: 'sk_test_ / rk_test_ in test, never live in test environments' },
    { name: 'STRIPE_WEBHOOK_SECRET', kind: 'webhook_secret', description: 'whsec_... per endpoint' },
  ],
  requiredConfiguration: [{ name: 'STRIPE_API_URL', type: 'url', required: false, description: 'default https://api.stripe.com' }],
  webhooks: { signatureScheme: 'stripe-signature-v1', replayProtection: 'TIMESTAMP', events: [
    { providerEvent: 'checkout.session.completed', mapsTo: ['payment.captured'] }, { providerEvent: 'checkout.session.async_payment_failed', mapsTo: ['payment.failed'] },
    { providerEvent: 'payment_intent.amount_capturable_updated', mapsTo: ['payment.authorized'] }, { providerEvent: 'payment_intent.canceled', mapsTo: ['payment.voided'] },
    { providerEvent: 'charge.refunded', mapsTo: ['refund.settled'] }, { providerEvent: 'refund.failed', mapsTo: ['refund.failed'] },
    { providerEvent: 'charge.dispute.created', mapsTo: ['dispute.opened'] }, { providerEvent: 'charge.dispute.closed', mapsTo: ['dispute.won', 'dispute.lost'] },
  ] },
  idempotency: { hosted_checkout: 'NATIVE_KEY', refund: 'NATIVE_KEY', capture: 'NATIVE_KEY', void: 'NATIVE_KEY', windowHours: 24 },
  retryRestrictions: [{ operation: '*', rule: 'retry only with the same Idempotency-Key within 24 h' }],
  settlement: { model: 'PROVIDER_SETTLES_MERCHANT', currencies: ['AED', 'GBP', 'USD', 'EUR'], reportFormats: ['balance_transactions-api'] },
  tokenPortability: 'PROVIDER_EXPORT',
  sandbox: { available: true, limits: ['test mode keys only; Egypt is not a Stripe merchant country'], docsUrl: 'https://docs.stripe.com/testing' },
  prerequisites: [{ kind: 'COMPANY_REGISTRATION', text: 'an entity in a Stripe-supported country' }, { kind: 'COMMERCIAL', text: 'founder decision to use Stripe for non-EGP markets' }],
  docs: [{ url: 'https://docs.stripe.com/api', title: 'Stripe API reference' }],
};
export const VENDOR_MANIFESTS: readonly ProviderManifest[] = [PAYMOB_MANIFEST, FAWRY_MANIFEST, STRIPE_MANIFEST];
