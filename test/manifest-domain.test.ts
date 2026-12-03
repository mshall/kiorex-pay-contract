import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertTransition, canChargeToken, canTransition, checkAdapterConformance, evaluateCapability, InvalidTransitionError, isTerminal, PAYMENT_ATTEMPT_MACHINE, PAYMENT_INTENT_MACHINE, PAYOUT_MACHINE, PROVIDER_MANIFEST_JSON_SCHEMA, reEnrolmentPlan, refundableMinor, STATE_MACHINES, validateManifest, type PaymentTokenReference } from '../src/index';
import { FAWRY_MANIFEST, PAYMOB_MANIFEST, STRIPE_MANIFEST } from '../src/psp-vendors';
import { createReferenceProvider, KXREF_MANIFEST } from '../src/reference';

describe('provider manifest', () => {
  it('the reference and the three vendor manifests validate, and none claims SANDBOX_VERIFIED', () => {
    for (const m of [KXREF_MANIFEST, PAYMOB_MANIFEST, FAWRY_MANIFEST, STRIPE_MANIFEST]) {
      const v = validateManifest(m); expect(v.issues, m.providerId).toEqual([]);
      expect(m.capabilities.some((c) => c.evidence === 'SANDBOX_VERIFIED' || c.evidence === 'PRODUCTION_VERIFIED')).toBe(false);
    }
  });
  it('reports every problem: undeclared capability, unknown currency, inline credential value, secret-looking text, unsupported without reason', () => {
    const bad = { ...PAYMOB_MANIFEST, currencies: ['EGP', 'egp'], unsupported: PAYMOB_MANIFEST.unsupported.slice(1).map((u, i) => (i === 0 ? { ...u, reason: '' } : u)), requiredCredentials: [{ name: 'PAYMOB_SECRET_KEY', kind: 'secret_key', description: 'x', value: 'egy_sk_live_abcdef123456' }] } as unknown;
    const v = validateManifest(bad); const msgs = v.issues.map((i) => `${i.path}: ${i.message}`).join('\n');
    expect(v.ok).toBe(false);
    expect(msgs).toMatch(/neither supported nor declared unsupported/); expect(msgs).toMatch(/unknown ISO 4217 code egp/); expect(msgs).toMatch(/VALUES never go in a manifest/); expect(msgs).toMatch(/looks like a secret/); expect(msgs).toMatch(/reason is required/);
  });
  it('SANDBOX_VERIFIED needs a dated note naming the run', () => {
    const m = { ...PAYMOB_MANIFEST, capabilities: PAYMOB_MANIFEST.capabilities.map((c, i) => (i === 0 ? { ...c, evidence: 'SANDBOX_VERIFIED' as const, notes: 'trust me' } : c)) };
    expect(validateManifest(m).issues.map((i) => i.message).join()).toMatch(/dated note/);
  });
  it('conformance catches a declared capability without its port, and a port not declared', () => {
    const { adapter } = createReferenceProvider();
    expect(checkAdapterConformance(adapter).ok).toBe(true);
    const { refund: _r, ...rest } = adapter.ports;
    expect(checkAdapterConformance({ ...adapter, ports: rest }).issues.map((i) => i.path)).toContain('ports.refund');
    const fewer = { ...adapter.manifest, capabilities: adapter.manifest.capabilities.filter((c) => c.id !== 'qr'), unsupported: [{ id: 'qr' as const, reason: 'not offered here' }] };
    expect(checkAdapterConformance({ manifest: fewer, ports: adapter.ports }).issues.map((i) => i.message)).toContain('port implemented but not declared in the manifest');
  });
  it('the published JSON Schema file equals the exported schema', () => {
    expect(JSON.parse(readFileSync(new URL('../schemas/provider-manifest.v1.schema.json', import.meta.url), 'utf8'))).toEqual(JSON.parse(JSON.stringify(PROVIDER_MANIFEST_JSON_SCHEMA)));
  });
});

describe('state machines and capability eligibility', () => {
  it('every target state exists and terminal states are explicit', () => {
    for (const [name, m] of Object.entries(STATE_MACHINES)) for (const [from, tos] of Object.entries(m)) for (const to of tos as string[]) expect(Object.keys(m), `${name} ${from}->${to}`).toContain(to);
    expect(isTerminal(PAYMENT_INTENT_MACHINE, 'REFUNDED')).toBe(true); expect(isTerminal(PAYMENT_ATTEMPT_MACHINE, 'CAPTURED')).toBe(true);
  });
  it('UNKNOWN never collapses silently and a payout is never confirmed straight from REQUESTED', () => {
    expect(canTransition(PAYMENT_ATTEMPT_MACHINE, 'CAPTURED', 'FAILED')).toBe(false);
    expect(canTransition(PAYOUT_MACHINE, 'REQUESTED', 'CONFIRMED')).toBe(false); expect(canTransition(PAYOUT_MACHINE, 'SUBMITTED', 'CONFIRMED')).toBe(true);
    expect(() => assertTransition('intent', PAYMENT_INTENT_MACHINE, 'REFUNDED', 'SUCCEEDED')).toThrow(InvalidTransitionError);
    expect(refundableMinor({ capturedMinor: 1000, refundedMinor: 300 }, 200)).toBe(500); expect(refundableMinor({ capturedMinor: 100, refundedMinor: 100 }, 50)).toBe(0);
  });
  it('capability eligibility: SANDBOX needs merchant and country, LIVE needs every layer', () => {
    expect(evaluateCapability('refund', { IMPLEMENTED: true }, 'SIMULATED').available).toBe(true);
    const s = evaluateCapability('refund', { IMPLEMENTED: true, DOCUMENTED: true, OPERATIONAL: true }, 'SANDBOX'); expect(s.available).toBe(false); expect(s.missing).toEqual(['COUNTRY_AVAILABLE', 'MERCHANT_ENABLED']);
    expect(evaluateCapability('refund', { IMPLEMENTED: true, DOCUMENTED: true, COUNTRY_AVAILABLE: true, MERCHANT_ENABLED: true, CONTRACT_APPROVED: true, SANDBOX_VERIFIED: true, OPERATIONAL: true }, 'LIVE').missing).toEqual(['PRODUCTION_APPROVED']);
  });
});

describe('saved methods (G4)', () => {
  const tok: PaymentTokenReference = { id: 'pm_1', customerRef: 'c', merchantAccountId: 'ma', providerId: 'kxref', providerAccountId: 'pa', providerToken: 't', methodId: 'card.visa', expiryMonth: 12, expiryYear: 2027, status: 'ACTIVE', consent: { capturedAt: '2026-12-01T00:00:00Z', channel: 'web', textVersion: 'v1', scope: 'CIT_AND_MIT' }, mandate: { id: 'm', maxAmountMinor: 50000, currency: 'EGP' } };
  const req = { providerId: 'kxref', providerAccountId: 'pa', merchantAccountId: 'ma', initiator: 'MIT' as const, mitReason: 'RECURRING' as const, amountMinor: 1000, currency: 'EGP', now: new Date('2026-12-03T00:00:00Z') };
  it('refuses non-portable, expired, unconsented and over-mandate charges with explicit reasons', () => {
    expect(canChargeToken(tok, req)).toEqual({ ok: true });
    expect(canChargeToken(tok, { ...req, providerId: 'paymob' })).toEqual({ ok: false, reason: 'NOT_PORTABLE_PROVIDER' });
    expect(canChargeToken(tok, { ...req, providerAccountId: 'other' })).toEqual({ ok: false, reason: 'NOT_PORTABLE_ACCOUNT' });
    expect(canChargeToken(tok, { ...req, now: new Date('2028-01-01T00:00:00Z') })).toEqual({ ok: false, reason: 'TOKEN_EXPIRED' });
    expect(canChargeToken(tok, { ...req, now: new Date('2027-12-31T23:59:59Z') })).toEqual({ ok: true });
    expect(canChargeToken({ ...tok, consent: { ...tok.consent, scope: 'CIT_ONLY' } }, req)).toEqual({ ok: false, reason: 'NO_MIT_CONSENT' });
    expect(canChargeToken({ ...tok, mandate: undefined }, req)).toEqual({ ok: false, reason: 'MANDATE_REQUIRED' });
    expect(canChargeToken(tok, { ...req, amountMinor: 50001 })).toEqual({ ok: false, reason: 'MANDATE_LIMIT' });
    expect(canChargeToken({ ...tok, consent: { ...tok.consent, revokedAt: '2026-12-02T00:00:00Z' } }, req)).toEqual({ ok: false, reason: 'CONSENT_REVOKED' });
  });
  it('switching provider accounts lists every active token for customer re-enrolment', () => {
    expect(reEnrolmentPlan([tok, { ...tok, id: 'pm_2', providerAccountId: 'pb' }, { ...tok, id: 'pm_3', status: 'REVOKED' }], { providerId: 'kxref', providerAccountId: 'pb' })).toEqual({ keep: ['pm_2'], reEnrol: ['pm_1'] });
  });
});
