import { describe, expect, it } from 'vitest';
import { createReferenceProvider, kxrefAmount } from '../src/reference';
import { fixedClock, testContext, testPayment, testSecret } from '../src/testkit';
import { classifyFailure, FAILURE_POLICY, type ProviderCallContext } from '../src/index';

const clock = fixedClock();
const ctx = (k: string, o: Partial<ProviderCallContext> = {}) => testContext({ idempotencyKey: k, clock, credentials: { KXREF_API_KEY: testSecret('k'), KXREF_WEBHOOK_SECRET: testSecret('w') }, ...o });

describe('synthetic reference provider scenarios', () => {
  it('scenario F: unknown outcome -> no failover, retries never double charge, inquiry finds the capture', async () => {
    const { adapter, control } = createReferenceProvider({ now: clock.now });
    const req = testPayment({ amountMinor: kxrefAmount('UNKNOWN'), paymentId: 'pay_f' });
    const e1 = await adapter.ports.acceptance!.createPayment(ctx('f1'), req).catch((e) => e);
    expect(classifyFailure(e1)).toBe('UNKNOWN'); expect(FAILURE_POLICY.UNKNOWN.failoverAllowed).toBe(false);
    await adapter.ports.acceptance!.createPayment(ctx('f1'), req).catch(() => undefined);
    expect(control.chargesFor('pay_f')).toBe(1);
    expect((await adapter.ports.status_inquiry!.inquire(ctx('q'), { paymentId: 'pay_f' })).state).toBe('CAPTURED');
  });
  it('outage: every call is PROVIDER_UNAVAILABLE and health says DOWN; nothing recorded', async () => {
    const { adapter, control } = createReferenceProvider({ now: clock.now }); control.setOutage(true);
    const e = await adapter.ports.acceptance!.createPayment(ctx('o1'), testPayment({ amountMinor: 15000, paymentId: 'pay_o' })).catch((x) => x);
    expect(classifyFailure(e)).toBe('PROVIDER_UNAVAILABLE'); expect(control.chargesFor('pay_o')).toBe(0);
    expect((await adapter.ports.health!.health(ctx('h'))).status).toBe('DOWN');
  });
  it('refuses SANDBOX and LIVE: the reference is SIMULATED evidence only', async () => {
    const { adapter } = createReferenceProvider();
    for (const mode of ['SANDBOX', 'LIVE'] as const) await expect(adapter.ports.acceptance!.createPayment(ctx('m', { mode }), testPayment({ amountMinor: 15000 }))).rejects.toMatchObject({ failureClass: 'DEFINITIVE', providerCode: 'kxref_simulated_only' });
  });
  it('hosted checkout -> payer completes -> signed webhook; pending -> settle; challenge -> complete', async () => {
    const { adapter, control } = createReferenceProvider({ now: clock.now });
    const s = await adapter.ports.hosted_checkout!.createHostedCheckout(ctx('h1'), testPayment({ amountMinor: 20000, paymentId: 'pay_h' }));
    control.payerCompletes(s.providerRef);
    const d = control.drainDeliveries(); expect(d).toHaveLength(1);
    const v = adapter.ports.webhook!.verifyWebhook(ctx('w'), { rawBody: d[0]!.rawBody, headers: d[0]!.headers });
    expect(v.verified && v.events[0]).toMatchObject({ type: 'payment.captured', paymentId: 'pay_h', amountMinor: 20000 });
    const p = await adapter.ports.acceptance!.createPayment(ctx('p1'), testPayment({ amountMinor: kxrefAmount('PENDING'), paymentId: 'pay_p' }));
    control.settlePending(p.providerRef!, 'FAIL'); expect(control.drainDeliveries()[0]!.event.type).toBe('payment.failed');
    const c = await adapter.ports.acceptance!.createPayment(ctx('c1'), testPayment({ amountMinor: kxrefAmount('CHALLENGE'), paymentId: 'pay_c' }));
    control.completeChallenge(c.providerRef!, true); expect((await adapter.ports.status_inquiry!.inquire(ctx('q'), { providerRef: c.providerRef!, paymentId: 'pay_c' })).state).toBe('CAPTURED');
  });
  it('disputes, payouts (RETURNED), cash reference, QR, terminal cancel, split legs and onboarding', async () => {
    const { adapter, control } = createReferenceProvider({ now: clock.now }); const P = adapter.ports;
    const ok = await P.acceptance!.createPayment(ctx('d1'), testPayment({ amountMinor: 30000, paymentId: 'pay_d' }));
    const dref = control.openDispute(ok.providerRef!);
    expect((await P.dispute!.listDisputes!(ctx('l'), { since: '2026-01-01' }))[0]).toMatchObject({ providerDisputeRef: dref, status: 'EVIDENCE_REQUIRED' });
    expect((await P.dispute!.submitEvidence!(ctx('ev'), { providerDisputeRef: dref, evidence: [{ kind: 'receipt', text: 'service delivered' }] })).outcome).toBe('SUCCEEDED');
    const po = await P.payout!.submitPayout(ctx('po'), { payoutId: 'po', amount: { amountMinor: kxrefAmount('RETURNED'), currency: 'EGP' }, beneficiaryRef: 'b', reference: 'r' });
    expect(po.status).toBe('SUBMITTED'); await P.payout!.payoutStatus(ctx('s1'), po); expect((await P.payout!.payoutStatus(ctx('s2'), po)).status).toBe('RETURNED');
    const cash = await P.cash_reference!.createCashReference(ctx('cr'), testPayment({ amountMinor: 5000, methodFamily: 'cash_reference', paymentId: 'pay_cr' }));
    expect(cash.reference).toMatch(/^\d{10,}$/); expect(cash.instructions.ar.length).toBeGreaterThan(0);
    expect((await P.qr!.createQr(ctx('qr'), testPayment({ amountMinor: 5000, methodFamily: 'qr' }))).payload).toMatch(/^KXREFQR\|/);
    const term = await P.terminal!.pushToTerminal(ctx('t'), { ...testPayment({ amountMinor: 5000, methodFamily: 'pos', paymentId: 'pay_t' }), terminalId: 'T1' });
    expect((await P.terminal!.cancelOnTerminal(ctx('tc'), { providerRef: term.providerRef!, terminalId: 'T1' })).outcome).toBe('SUCCEEDED');
    await expect(P.marketplace_split!.createSplitPayment(ctx('sp'), { ...testPayment({ amountMinor: 10000 }), legs: [{ providerMerchantRef: 'm1', amount: { amountMinor: 9000, currency: 'EGP' }, role: 'MERCHANT' }, { providerMerchantRef: 'pl', amount: { amountMinor: 999, currency: 'EGP' }, role: 'PLATFORM_COMMISSION' }] })).rejects.toMatchObject({ providerCode: 'legs_do_not_sum' });
    const ob = await P.merchant_onboarding!.startOnboarding(ctx('ob'), { merchantAccountId: 'ma', legalName: 'Clinic One', country: 'EG', returnUrl: 'https://r.test.invalid' });
    expect((await P.merchant_onboarding!.onboardingStatus(ctx('obs'), ob)).status).toBe('APPROVED');
  });
  it('settlement lines balance: gross - fees = net per line, refunds negative', async () => {
    const { adapter } = createReferenceProvider({ now: clock.now }); const P = adapter.ports;
    const a = await P.acceptance!.createPayment(ctx('s1'), testPayment({ amountMinor: 10000, paymentId: 'p1' }));
    await P.refund!.refund(ctx('s2'), { providerRef: a.providerRef!, paymentId: 'p1', refundId: 'r1', amount: { amountMinor: 2500, currency: 'EGP' }, priorRefundedMinor: 0 });
    const lines = await P.settlement_report!.fetchSettlements!(ctx('s3', { config: { KXREF_FEE_BPS: 275 } }), { from: '2026-12-01', to: '2026-12-31' });
    expect(lines.map((l) => [l.kind, l.gross.amountMinor, l.fees.amountMinor, l.net.amountMinor])).toEqual([['PAYMENT', 10000, 275, 9725], ['REFUND', -2500, 0, -2500]]);
    for (const l of lines) expect(l.gross.amountMinor - l.fees.amountMinor).toBe(l.net.amountMinor);
    const f = P.settlement_report!.parseSettlementFile!(ctx('f'), 'batch,kind,ref,currency,gross,fee,date\nB1,PAYMENT,x,EGP,10000,275,2026-12-03\nB1,PAYMENT,y,EGP,1.5,0,2026-12-03\nB1,WHAT,z,EGP,1,0,2026-12-03');
    expect(f.lines).toHaveLength(1); expect(f.rejected.map((r) => r.reason)).toEqual(['BAD_VALUE', 'BAD_KIND']);
  });
});
