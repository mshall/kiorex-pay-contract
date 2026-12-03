import { describe, expect, it } from 'vitest';
import { createPayClient, fulfilmentDecision, KIORLY_PAY_API_BASE_PATH, nextPollDelayMs, onReturnFromProvider, PayApiError, planUiStep, type ControlPlaneSigner } from '../src/client';

const signerCalls: Parameters<ControlPlaneSigner>[0][] = [];
const signer: ControlPlaneSigner = (i) => { signerCalls.push(i); return { headers: { 'X-Kiorex-Product-Key': i.productKey, 'X-Kiorly-Timestamp': '1', 'X-Kiorly-Nonce': 'n', 'X-Kiorly-Signature': `sig:${i.method}:${i.path}:${i.body ?? ''}` } }; };

describe('product client SDK', () => {
  it('signs method + path (no query) + body with the injected control-plane signer, sends Idempotency-Key on POST only', async () => {
    const seen: { url: string; headers: Record<string, string>; body?: string; method: string }[] = [];
    const c = createPayClient({ baseUrl: 'https://api.kiorex.test/', productKey: 'kiorly-clinic', productSecret: 'test_only_product_secret', signer, newKey: () => 'gen-key', fetch: async (url, init) => { seen.push({ url, ...init }); return { status: 200, text: async () => JSON.stringify({ id: 'pi_1', status: 'REQUIRES_METHOD' }) }; } });
    await c.createIntent({ merchantRef: { product: 'clinic', orgId: 'org1' }, subject: { type: 'appointment', id: 'a1' }, amount: { amountMinor: 15000, currency: 'EGP' }, returnUrl: 'https://clinic.test/return' }, { idempotencyKey: 'appt-a1-deposit' });
    await c.listMethods({ country: 'EG', currency: 'EGP', amountMinor: 15000, product: 'clinic', orgId: 'org1', channel: 'web' });
    expect(seen[0]!.url).toBe(`https://api.kiorex.test${KIORLY_PAY_API_BASE_PATH}/payment-intents`);
    expect(seen[0]!.headers['Idempotency-Key']).toBe('appt-a1-deposit'); expect(seen[1]!.headers['Idempotency-Key']).toBeUndefined();
    expect(signerCalls[0]).toMatchObject({ method: 'POST', path: '/api/v1/kiorly-pay/v1/payment-intents', productKey: 'kiorly-clinic' }); expect(signerCalls[0]!.body).toBe(seen[0]!.body);
    expect(signerCalls[1]!.path).toBe('/api/v1/kiorly-pay/v1/methods'); expect(seen[1]!.url).toContain('?country=EG&currency=EGP');
  });
  it('turns the error envelope into PayApiError and refuses provider secrets in its config', async () => {
    const c = createPayClient({ baseUrl: 'https://api.kiorex.test', productKey: 'k', productSecret: 's', signer, fetch: async () => ({ status: 409, text: async () => JSON.stringify({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'different body' }) }) });
    await expect(c.cancelIntent('pi_1', { idempotencyKey: 'x' })).rejects.toBeInstanceOf(PayApiError);
    expect(() => createPayClient({ baseUrl: 'x', productKey: 'k', productSecret: 'sk_live_abcdefgh', signer })).toThrow(/provider secret/);
  });
  it('plans UI steps for every standard action and never treats a redirect as payment', () => {
    expect(planUiStep({ type: 'redirect', url: 'https://pay.test/x' })).toEqual({ kind: 'navigate', url: 'https://pay.test/x' });
    expect(planUiStep({ type: 'redirect', url: 'http://evil.test/x' }).kind).toBe('invalid');
    expect(planUiStep({ type: 'qr', kind: 'LINK', content: 'https://l' })).toEqual({ kind: 'show_qr', content: 'https://l', isBankAppQr: false });
    expect(planUiStep({ type: 'cash_reference', reference: '123', amountMinor: 100, currency: 'EGP', instructions: { en: 'e', ar: 'ع' } }).kind).toBe('show_reference');
    expect(planUiStep({ type: 'mobile_sdk_init', sdk: 'paymob', payload: { clientSecret: 'cs' } }).kind).toBe('start_sdk');
    expect(planUiStep({ type: 'embedded', clientSecret: 'cs', publicKey: 'sk_live_abcdefgh' }).kind).toBe('invalid');
    expect(planUiStep({ type: 'pending', pollAfterMs: 2000 })).toEqual({ kind: 'poll', afterMs: 2000 });
    expect(onReturnFromProvider().next).toBe('FETCH_INTENT_FROM_SERVER');
  });
  it('fulfils only on verified success (or an authorisation the product captures at confirmation)', () => {
    expect(fulfilmentDecision({ status: 'SUCCEEDED', captureMode: 'AUTO' })).toBe('FULFIL');
    expect(fulfilmentDecision({ status: 'AUTHORIZED', captureMode: 'MANUAL' })).toBe('FULFIL');
    expect(fulfilmentDecision({ status: 'UNKNOWN', captureMode: 'AUTO' })).toBe('WAIT'); expect(fulfilmentDecision({ status: 'PROCESSING', captureMode: 'AUTO' })).toBe('WAIT');
    expect(fulfilmentDecision({ status: 'FAILED', captureMode: 'AUTO' })).toBe('DO_NOT_FULFIL');
    expect(nextPollDelayMs(0)).toBe(2000); expect(nextPollDelayMs(20)).toBe(30000);
  });
});
