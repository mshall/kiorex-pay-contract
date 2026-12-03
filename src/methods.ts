/**
 * Payment method catalogue and standard checkout actions (mandate section 24). The catalogue names what COULD exist; whether a method is
 * available for a payment is decided only by the capability registry (capabilities.ts eligibility), never assumed from this list.
 * Products work with method FAMILIES plus an optional brand hint; provider names never appear in generic workflows.
 */
export type MethodFamily = 'card' | 'wallet' | 'cash_reference' | 'bank_transfer' | 'qr' | 'pos' | 'link' | 'instalments' | 'bnpl' | 'offline_cash' | 'corporate';
export const METHOD_FAMILIES: readonly MethodFamily[] = ['card', 'wallet', 'cash_reference', 'bank_transfer', 'qr', 'pos', 'link', 'instalments', 'bnpl', 'offline_cash', 'corporate'];

export interface MethodDefinition {
  id: string;
  family: MethodFamily;
  label: { en: string; ar: string };
  /** Markets where this method is known to exist (ISO 3166-1 alpha-2). Informational only: availability comes from the registry. */
  knownMarkets: readonly string[];
  /** Brand assets may be shown only when the scheme requires it (Apple Pay, Google Pay, mada, Meeza). */
  brandingRequired: boolean;
}
const m = (id: string, family: MethodFamily, en: string, ar: string, knownMarkets: string[], brandingRequired = false): MethodDefinition => ({ id, family, label: { en, ar }, knownMarkets, brandingRequired });
export const METHOD_CATALOGUE: readonly MethodDefinition[] = Object.freeze([
  m('card.visa', 'card', 'Visa', 'فيزا', ['*'], true),
  m('card.mastercard', 'card', 'Mastercard', 'ماستركارد', ['*'], true),
  m('card.meeza', 'card', 'Meeza', 'ميزة', ['EG'], true),
  m('card.mada', 'card', 'mada', 'مدى', ['SA'], true),
  m('card.amex', 'card', 'American Express', 'أمريكان إكسبريس', ['*'], true),
  m('wallet.vodafone_cash', 'wallet', 'Vodafone Cash', 'فودافون كاش', ['EG']),
  m('wallet.orange_cash', 'wallet', 'Orange Cash', 'أورنج كاش', ['EG']),
  m('wallet.etisalat_cash', 'wallet', 'e& Cash', 'اي آند كاش', ['EG']),
  m('wallet.we_pay', 'wallet', 'WE Pay', 'وي باي', ['EG']),
  m('wallet.apple_pay', 'wallet', 'Apple Pay', 'Apple Pay', ['*'], true),
  m('wallet.google_pay', 'wallet', 'Google Pay', 'Google Pay', ['*'], true),
  m('cash_reference.fawry', 'cash_reference', 'Pay at a Fawry outlet', 'الدفع في منافذ فوري', ['EG']),
  m('cash_reference.sadad', 'cash_reference', 'SADAD bill payment', 'سداد', ['SA']),
  m('bank_transfer.domestic', 'bank_transfer', 'Bank transfer', 'تحويل بنكي', ['*']),
  m('bank_transfer.instapay', 'bank_transfer', 'InstaPay', 'إنستاباي', ['EG']),
  m('bank_transfer.ipn', 'bank_transfer', 'Instant bank transfer (IPN)', 'تحويل بنكي فوري', ['EG']),
  m('qr.instapay', 'qr', 'InstaPay QR', 'رمز إنستاباي', ['EG']),
  m('qr.meeza', 'qr', 'Meeza QR', 'رمز ميزة', ['EG']),
  m('qr.link', 'qr', 'Payment link QR', 'رمز رابط الدفع', ['*']),
  m('pos.card_present', 'pos', 'Card terminal', 'جهاز نقاط البيع', ['*']),
  m('link.hosted', 'link', 'Payment link', 'رابط الدفع', ['*']),
  m('instalments.card', 'instalments', 'Card instalments', 'التقسيط بالبطاقة', ['*']),
  m('bnpl.valu', 'bnpl', 'valU', 'ڤاليو', ['EG'], true),
  m('bnpl.tabby', 'bnpl', 'Tabby', 'تابي', ['SA', 'AE', 'KW'], true),
  m('bnpl.tamara', 'bnpl', 'Tamara', 'تمارا', ['SA', 'AE', 'KW'], true),
  m('offline_cash.desk', 'offline_cash', 'Cash at the desk', 'نقداً في الاستقبال', ['*']),
  m('corporate.invoice', 'corporate', 'Corporate invoice', 'فاتورة شركات', ['*']),
]);
export const methodById = (id: string): MethodDefinition | undefined => METHOD_CATALOGUE.find((x) => x.id === id);
export const familyOf = (methodId: string): MethodFamily | undefined => methodById(methodId)?.family ?? (METHOD_FAMILIES as readonly string[]).find((f) => methodId === f || methodId.startsWith(`${f}.`)) as MethodFamily | undefined;

/** Bilingual payer instructions. */
export interface Instructions { en: string; ar: string }
/**
 * The standard checkout actions (what the product UI or app does next). A product never branches on the provider: it renders the action.
 * Redirect returns are never proof of payment: the status comes from a verified webhook or a status inquiry.
 */
export type CheckoutAction =
  | { type: 'redirect'; url: string; method?: 'GET' | 'POST'; fields?: Record<string, string>; expiresAt?: string }
  | { type: 'mobile_sdk_init'; sdk: string; payload: Record<string, string>; expiresAt?: string }
  | { type: 'embedded'; clientSecret: string; publicKey?: string; scriptUrl?: string; expiresAt?: string }
  | { type: 'qr'; kind: 'PROVIDER' | 'LINK'; content: string; expiresAt?: string }
  | { type: 'cash_reference'; reference: string; expiresAt?: string; amountMinor: number; currency: string; instructions: Instructions }
  | { type: 'bank_transfer'; reference: string; beneficiaryLabel?: string; accountMasked?: string; bankName?: string; amountMinor: number; currency: string; expiresAt?: string; instructions: Instructions }
  | { type: 'auth_challenge'; url?: string; sdkPayload?: Record<string, string>; expiresAt?: string }
  | { type: 'terminal'; terminalId: string; displayMessage?: Instructions }
  | { type: 'pending'; pollAfterMs: number; instructions?: Instructions }
  | { type: 'none' };
export type CheckoutActionType = CheckoutAction['type'];
export const CHECKOUT_ACTION_TYPES: readonly CheckoutActionType[] = ['redirect', 'mobile_sdk_init', 'embedded', 'qr', 'cash_reference', 'bank_transfer', 'auth_challenge', 'terminal', 'pending', 'none'];

/** Structural validation of an action (used by the product client before rendering and by the contract kit on adapter output). */
export function validateCheckoutAction(a: unknown): string[] {
  const e: string[] = []; const x = a as Record<string, unknown> | null;
  if (!x || typeof x !== 'object' || !(CHECKOUT_ACTION_TYPES as readonly unknown[]).includes(x.type)) return ['unknown action type'];
  const str = (k: string) => { if (typeof x[k] !== 'string' || !(x[k] as string)) e.push(`${String(x.type)}.${k} required`); };
  const https = (k: string) => { if (typeof x[k] === 'string' && !/^https:\/\//.test(x[k] as string) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(x[k] as string)) e.push(`${String(x.type)}.${k} must be https`); };
  switch (x.type) {
    case 'redirect': str('url'); https('url'); break;
    case 'mobile_sdk_init': str('sdk'); if (!x.payload || typeof x.payload !== 'object') e.push('mobile_sdk_init.payload required'); break;
    case 'embedded': str('clientSecret'); break;
    case 'qr': str('content'); if (x.kind !== 'PROVIDER' && x.kind !== 'LINK') e.push('qr.kind must be PROVIDER or LINK'); break;
    case 'cash_reference': case 'bank_transfer': str('reference'); if (!Number.isSafeInteger(x.amountMinor)) e.push(`${x.type}.amountMinor must be an integer`); str('currency'); if (!x.instructions) e.push(`${x.type}.instructions required`); break;
    case 'auth_challenge': if (!x.url && !x.sdkPayload) e.push('auth_challenge needs url or sdkPayload'); if (x.url) https('url'); break;
    case 'terminal': str('terminalId'); break;
    case 'pending': if (!Number.isSafeInteger(x.pollAfterMs) || (x.pollAfterMs as number) < 0) e.push('pending.pollAfterMs must be a non-negative integer'); break;
  }
  if (JSON.stringify(x).match(/\b(sk_live_|sk_test_|egy_sk_|secret_key)/i)) e.push('action must not carry a server secret');
  return e;
}
