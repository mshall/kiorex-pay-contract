import { describe, expect, it } from 'vitest';
import { referenceContractDriver, runContractCheck, type ContractDriver } from '../src/testkit';
import type { ProviderAdapter } from '../src/ports';

/** Wrap the reference driver so each instance's adapter is mutated: the kit must FAIL the matching check. */
const broken = (mutate: (a: ProviderAdapter) => ProviderAdapter): ContractDriver => {
  const d = referenceContractDriver();
  return { ...d, create: () => { const i = d.create(); return { ...i, adapter: mutate(i.adapter) }; } };
};
const status = async (d: ContractDriver, id: string) => (await runContractCheck(d, id)).status;

describe('the contract kit catches broken adapters', () => {
  it('ignoring idempotency keys (double charge) fails acceptance.idempotent', async () => {
    const d = broken((a) => ({ ...a, ports: { ...a.ports, acceptance: { createPayment: (ctx, r) => a.ports.acceptance!.createPayment({ ...ctx, idempotencyKey: `${ctx.idempotencyKey}-${Math.random()}` }, r) } } }));
    expect(await status(d, 'acceptance.idempotent')).toBe('FAIL');
  });
  it('reporting a decline as UNKNOWN fails acceptance.decline', async () => {
    const d = broken((a) => ({ ...a, ports: { ...a.ports, acceptance: { createPayment: async (ctx, r) => { const x = await a.ports.acceptance!.createPayment(ctx, r); return x.failure?.failureClass === 'BUSINESS_REJECTION' ? { ...x, failure: { failureClass: 'UNKNOWN' } } : x; } } } }));
    expect(await status(d, 'acceptance.decline')).toBe('FAIL');
  });
  it('accepting any webhook signature fails webhook.tampered and webhook.wrong-secret', async () => {
    const d = broken((a) => ({ ...a, ports: { ...a.ports, webhook: { verifyWebhook: () => ({ verified: true, events: [{ eventId: 'e', type: 'payment.captured', pspRef: 'x', amountMinor: 1, occurredAt: '2026-12-03T00:00:00Z' }] }) } } }));
    expect(await status(d, 'webhook.tampered')).toBe('FAIL'); expect(await status(d, 'webhook.wrong-secret')).toBe('FAIL'); expect(await status(d, 'webhook.missing-signature')).toBe('FAIL');
  });
  it('a refund that skips the cumulative guard fails refund.cumulative', async () => {
    const d = broken((a) => ({ ...a, ports: { ...a.ports, refund: { refund: async (ctx, r) => { try { return await a.ports.refund!.refund(ctx, r); } catch { return { outcome: 'SUCCEEDED', providerRef: 'r' }; } } } } }));
    expect(await status(d, 'refund.cumulative')).toBe('FAIL');
  });
  it('leaking a credential into an error fails redaction.errors', async () => {
    const d = broken((a) => ({ ...a, ports: { ...a.ports, acceptance: { createPayment: async (ctx, r) => { try { return await a.ports.acceptance!.createPayment(ctx, r); } catch { throw new Error(`failed with key ${ctx.credentials.KXREF_API_KEY}`); } } } } }));
    expect(await status(d, 'redaction.errors')).toBe('FAIL');
  });
  it('a capability declared unsupported is reported UNSUPPORTED with its reason, not failed and not passed', async () => {
    const d = broken((a) => ({ manifest: { ...a.manifest, capabilities: a.manifest.capabilities.filter((c) => c.id !== 'payout'), unsupported: [{ id: 'payout', reason: 'needs regulatory approval (G3)' }] }, ports: (({ payout: _p, ...rest }) => rest)(a.ports) }));
    const r = await runContractCheck(d, 'payout.lifecycle'); expect(r.status).toBe('UNSUPPORTED'); expect(r.detail).toMatch(/regulatory/);
  });
  it('a driver without a scenario reports NOT_EXERCISED (never a silent pass)', async () => {
    const d = { ...referenceContractDriver(), amounts: { SUCCEED: 15000 } };
    expect(await status(d, 'acceptance.unknown')).toBe('NOT_EXERCISED');
  });
});
