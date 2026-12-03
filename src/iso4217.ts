/**
 * ISO 4217 minor-unit exponents (the "E" column of the ISO 4217 list). Amounts are always integer minor units of the currency:
 * JPY and other zero-decimal currencies have exponent 0, KWD/BHD/OMR/JOD/IQD/LYD/TND have exponent 3, CLF and UYW have 4.
 * An unknown currency is REFUSED (never assumed to have 2 decimals): add it here with its official exponent.
 * Source: ISO 4217 list one (current currencies). Funds codes and precious metals (XAU, XAG, XDR, ...) are deliberately left out.
 */
const E0 = ['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'] as const;
const E3 = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'] as const;
const E4 = ['CLF', 'UYW'] as const;
const E2 = [
  'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BMD', 'BND', 'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD',
  'CAD', 'CDF', 'CHF', 'CNY', 'COP', 'CRC', 'CUP', 'CVE', 'CZK', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP', 'GMD',
  'GTQ', 'GYD', 'HKD', 'HNL', 'HTG', 'HUF', 'IDR', 'ILS', 'INR', 'IRR', 'JMD', 'KES', 'KGS', 'KHR', 'KPW', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'MAD',
  'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR', 'NZD', 'PAB', 'PEN', 'PGK', 'PHP',
  'PKR', 'PLN', 'QAR', 'RON', 'RSD', 'RUB', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD', 'SHP', 'SLE', 'SOS', 'SRD', 'SSP', 'STN', 'SVC', 'SYP', 'SZL', 'THB', 'TJS',
  'TMT', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'USD', 'UYU', 'UZS', 'VES', 'WST', 'XCD', 'YER', 'ZAR', 'ZMW', 'ZWG',
] as const;

export const ISO4217_EXPONENTS: Readonly<Record<string, number>> = Object.freeze(Object.fromEntries([
  ...E0.map((c) => [c, 0] as const), ...E2.map((c) => [c, 2] as const), ...E3.map((c) => [c, 3] as const), ...E4.map((c) => [c, 4] as const),
]));

export const ZERO_DECIMAL_CURRENCIES: readonly string[] = E0;
export const THREE_DECIMAL_CURRENCIES: readonly string[] = E3;

export class UnknownCurrencyError extends Error {
  readonly code = 'PAY_UNKNOWN_CURRENCY';
  constructor(readonly currency: string) { super(`unknown or unsupported ISO 4217 currency: ${JSON.stringify(currency)}`); this.name = 'UnknownCurrencyError'; }
}

export const isIsoCurrency = (c: unknown): c is string => typeof c === 'string' && Object.prototype.hasOwnProperty.call(ISO4217_EXPONENTS, c);

/** Exponent of an ISO 4217 code (upper case required: 'egp' is refused so that a typo never silently passes). */
export function currencyExponent(currency: string): number {
  if (!isIsoCurrency(currency)) throw new UnknownCurrencyError(currency);
  return ISO4217_EXPONENTS[currency]!;
}
