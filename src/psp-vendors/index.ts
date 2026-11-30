/**
 * PSP vendor wire formats owned by Kiorly Pay (ADR-096 G-01): Paymob Accept (intention API, processed-callback HMAC, refund)
 * and FawryPay (hosted checkout, callback v2 signature, refund, status). Pure functions over node:crypto: no network and no
 * secrets. Moved verbatim from kiorly-lab and kiorly-pharmacy `providers/vendors/{paymob,fawry}.ts`, which were byte-identical.
 * Products keep their own HTTP calls, config and webhook routing; only the vendor format and signature logic is shared.
 */
export * from "./paymob";
export * from "./fawry";
