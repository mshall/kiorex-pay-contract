/**
 * Reusable provider contract test kit (mandate section 36). Every adapter runs the same checks; a check is PASS, FAIL, UNSUPPORTED (the manifest
 * declares the capability unsupported, with a reason) or NOT_EXERCISED (supported, but the driver gave no way to trigger the scenario: listed
 * as a gap, never counted as a pass). Framework-agnostic: `runProviderContract` returns a report; `defineProviderContractSuite` maps the checks
 * onto any describe/it runner (vitest, jest, node:test).
 *
 * The same driver works for the synthetic reference provider (SIMULATED) and, when sandbox credentials resolve, for a real sandbox run
 * (mode SANDBOX). A sandbox run is the only thing that can justify the SANDBOX_VERIFIED label; this kit never fabricates one.
 */
import { checkAdapterConformance, validateManifest } from '../manifest';
import { FAILURE_POLICY, PayProviderError, classifyFailure, type FailureClass } from '../failure';
import { validateCheckoutAction } from '../methods';
import { ZERO_DECIMAL_CURRENCIES, THREE_DECIMAL_CURRENCIES } from '../iso4217';
import type { CapabilityId } from '../capabilities';
import type { OperationResult, ProviderAdapter, ProviderCallContext, WebhookInput } from '../ports';
import type { PayMode } from '../capabilities';
import { testPayment } from './fixtures';
import { tamper } from './simulator';

export type ContractScenario = 'SUCCEED' | 'DECLINE' | 'PENDING' | 'UNKNOWN' | 'UNAVAILABLE' | 'CHALLENGE' | 'CUSTOMER_CANCEL' | 'RETRYABLE';

export interface ContractInstance {
  adapter: ProviderAdapter;
  /** A correctly signed webhook produced by this instance after `trigger` ran (simulator or provider sandbox delivery). */
  nextWebhook?(): Promise<WebhookInput | undefined>;
  /** Drive the payer side of a deferred flow (hosted page, link, wallet...). */
  payerCompletes?(providerRef: string): Promise<void>;
  /** Enrol a saved method and return the provider token (needed by token_charge checks). */
  enrolToken?(ctx: ProviderCallContext): Promise<string>;
  /** Count provider-side charges for a payment id when the instance can observe it (simulators). */
  chargesFor?(paymentId: string): number;
}

export interface ContractDriver {
  name: string;
  mode: PayMode;
  /** Fresh, isolated instance per check. */
  create(): ContractInstance;
  /** Build a call context; `account` distinguishes provider accounts for isolation checks ('A' and 'B'). */
  context(o: { idempotencyKey: string; account?: 'A' | 'B'; credentialsOverride?: Record<string, string> }): ProviderCallContext;
  currency: string;
  /** Amount (minor units) that triggers each scenario; a missing scenario is reported NOT_EXERCISED. */
  amounts: Partial<Record<ContractScenario, number>>;
  /** Credential names whose wrong values must fail webhook verification. */
  webhookSecretName?: string;
  /** Extra currencies to prove zero- and three-decimal precision, with a SUCCEED amount in each. */
  precisionCurrencies?: { currency: string; amountMinor: number }[];
  /** Values that must never appear in errors or results (the resolved credentials). */
  knownSecrets: string[];
}

export type CheckStatus = 'PASS' | 'FAIL' | 'UNSUPPORTED' | 'NOT_EXERCISED';
export interface CheckResult { id: string; capability: CapabilityId | 'manifest'; title: string; status: CheckStatus; detail?: string }
export interface ContractReport { driver: string; providerId: string; adapterVersion: string; mode: PayMode; results: CheckResult[]; counts: Record<CheckStatus, number>; ok: boolean }

class NotExercised extends Error { constructor(reason: string) { super(reason); } }
const need = (c: boolean, msg: string) => { if (!c) throw new Error(msg); };
const notExercised = (reason: string): never => { throw new NotExercised(reason); };

interface Check { id: string; capability: CapabilityId | 'manifest'; title: string; run(d: ContractDriver): Promise<void> }

let keySeq = 0;
const key = (p: string) => `ct-${p}-${++keySeq}`;
const amountOf = (d: ContractDriver, s: ContractScenario) => d.amounts[s] ?? notExercised(`driver has no amount for ${s}`);
async function outcome(fn: () => Promise<OperationResult>): Promise<{ result?: OperationResult; failureClass?: FailureClass; error?: unknown }> {
  try { const r = await fn(); return { result: r, ...(r.failure ? { failureClass: r.failure.failureClass } : {}) }; } catch (e) { return { failureClass: classifyFailure(e), error: e }; }
}
const accept = async (d: ContractDriver, inst: ContractInstance, amountMinor: number, k = key('pay'), account: 'A' | 'B' = 'A', currency = d.currency) => {
  const ctx = d.context({ idempotencyKey: k, account });
  const req = testPayment({ amountMinor, currency, paymentId: `pay_${k}`, attemptId: `att_${k}` });
  const p = inst.adapter.ports;
  if (p.acceptance) return outcome(() => p.acceptance!.createPayment(ctx, req));
  if (p.authorization) return outcome(() => p.authorization!.authorize(ctx, { ...req, captureMode: 'AUTO' }));
  return notExercised('no direct acceptance or authorization port');
};
const succeeded = async (d: ContractDriver, inst: ContractInstance, amountMinor = amountOf(d, 'SUCCEED'), account: 'A' | 'B' = 'A') => {
  const r = await accept(d, inst, amountMinor, key('ok'), account);
  need(r.result?.outcome === 'SUCCEEDED' && !!r.result.providerRef, `expected SUCCEEDED, got ${r.result?.outcome ?? r.failureClass}`);
  return r.result!.providerRef!;
};

const CHECKS: Check[] = [
  { id: 'manifest.valid', capability: 'manifest', title: 'manifest validates (every capability supported or declared unsupported with a reason)', async run(d) { const v = validateManifest(d.create().adapter.manifest); need(v.ok, v.issues.map((i) => `${i.path}: ${i.message}`).join('; ')); } },
  { id: 'manifest.conformance', capability: 'manifest', title: 'ports match the manifest exactly', async run(d) { const v = checkAdapterConformance(d.create().adapter); need(v.ok, v.issues.map((i) => `${i.path}: ${i.message}`).join('; ')); } },
  { id: 'manifest.no-secrets', capability: 'manifest', title: 'manifest carries no credential values', async run(d) { const s = JSON.stringify(d.create().adapter.manifest); for (const k of d.knownSecrets) need(!s.includes(k), 'a credential value appears in the manifest'); } },

  { id: 'acceptance.success', capability: 'acceptance', title: 'success returns a provider reference', async run(d) { await succeeded(d, d.create()); } },
  { id: 'acceptance.idempotent', capability: 'acceptance', title: 'same idempotency key twice: same provider reference, one charge', async run(d) {
    const inst = d.create(); const k = key('idem'); const a = await accept(d, inst, amountOf(d, 'SUCCEED'), k); const b = await accept(d, inst, amountOf(d, 'SUCCEED'), k);
    need(a.result?.providerRef !== undefined && a.result.providerRef === b.result?.providerRef, 'second call with the same key returned a different reference');
    if (inst.chargesFor) need(inst.chargesFor(`pay_${k}`) === 1, `charged ${inst.chargesFor(`pay_${k}`)} times`);
  } },
  { id: 'acceptance.key-reuse', capability: 'acceptance', title: 'same key with a different request is refused, not executed', async run(d) {
    const inst = d.create(); const k = key('reuse'); await accept(d, inst, amountOf(d, 'SUCCEED'), k);
    const b = await accept(d, inst, amountOf(d, 'SUCCEED') + 100, k);
    need(b.failureClass === 'DEFINITIVE', `expected DEFINITIVE, got ${b.result?.outcome ?? b.failureClass}`);
  } },
  { id: 'acceptance.decline', capability: 'acceptance', title: 'decline is BUSINESS_REJECTION (no failover, no blind retry)', async run(d) { const r = await accept(d, d.create(), amountOf(d, 'DECLINE')); need(r.failureClass === 'BUSINESS_REJECTION', `got ${r.failureClass ?? r.result?.outcome}`); } },
  { id: 'acceptance.pending', capability: 'acceptance', title: 'async outcome is PENDING with a pending action', async run(d) { const r = await accept(d, d.create(), amountOf(d, 'PENDING')); need(r.result?.outcome === 'PENDING', `got ${r.result?.outcome ?? r.failureClass}`); if (r.result?.action) need(validateCheckoutAction(r.result.action).length === 0, 'invalid action'); } },
  { id: 'acceptance.unknown', capability: 'acceptance', title: 'timeout after send is UNKNOWN: may have charged, no failover, inquiry required', async run(d) {
    const inst = d.create(); const r = await accept(d, inst, amountOf(d, 'UNKNOWN'));
    need(r.failureClass === 'UNKNOWN', `got ${r.failureClass ?? r.result?.outcome}`);
    need(FAILURE_POLICY.UNKNOWN.mayHaveCharged && !FAILURE_POLICY.UNKNOWN.failoverAllowed, 'policy must forbid failover');
  } },
  { id: 'acceptance.unavailable', capability: 'acceptance', title: 'connection refused is PROVIDER_UNAVAILABLE (safe failover) and nothing was charged', async run(d) {
    const inst = d.create(); const k = key('down'); const r = await accept(d, inst, amountOf(d, 'UNAVAILABLE'), k);
    need(r.failureClass === 'PROVIDER_UNAVAILABLE', `got ${r.failureClass ?? r.result?.outcome}`);
    if (inst.chargesFor) need(inst.chargesFor(`pay_${k}`) === 0, 'charged despite unavailable');
  } },
  { id: 'acceptance.retryable', capability: 'acceptance', title: 'RETRYABLE then the same key succeeds once', async run(d) {
    const inst = d.create(); const k = key('retry'); const a = await accept(d, inst, amountOf(d, 'RETRYABLE'), k);
    need(a.failureClass === 'RETRYABLE', `first call: ${a.failureClass ?? a.result?.outcome}`);
    const b = await accept(d, inst, amountOf(d, 'RETRYABLE'), k); need(b.result?.outcome === 'SUCCEEDED', `retry: ${b.result?.outcome ?? b.failureClass}`);
    if (inst.chargesFor) need(inst.chargesFor(`pay_${k}`) === 1, 'double charge on retry');
  } },
  { id: 'acceptance.challenge', capability: 'acceptance', title: 'authentication is REQUIRES_ACTION with an auth_challenge', async run(d) { const r = await accept(d, d.create(), amountOf(d, 'CHALLENGE')); need(r.result?.outcome === 'REQUIRES_ACTION' && r.result.action?.type === 'auth_challenge', `got ${r.result?.outcome ?? r.failureClass}`); need(validateCheckoutAction(r.result!.action).length === 0, 'invalid action'); } },
  { id: 'acceptance.customer-cancel', capability: 'acceptance', title: 'payer cancellation is CUSTOMER_CANCEL', async run(d) { const r = await accept(d, d.create(), amountOf(d, 'CUSTOMER_CANCEL')); need(r.failureClass === 'CUSTOMER_CANCEL', `got ${r.failureClass ?? r.result?.outcome}`); } },
  { id: 'acceptance.precision', capability: 'acceptance', title: 'zero- and three-decimal currencies keep exact minor units', async run(d) {
    const list = (d.precisionCurrencies ?? []).filter((c) => ZERO_DECIMAL_CURRENCIES.includes(c.currency) || THREE_DECIMAL_CURRENCIES.includes(c.currency));
    if (!list.length) notExercised('driver lists no zero- or three-decimal currency');
    for (const c of list) {
      const inst = d.create(); const k = key('prec'); const r = await accept(d, inst, c.amountMinor, k, 'A', c.currency);
      need(r.result?.outcome === 'SUCCEEDED', `${c.currency}: ${r.result?.outcome ?? r.failureClass}`);
      if (inst.adapter.ports.status_inquiry) { const s = await inst.adapter.ports.status_inquiry.inquire(d.context({ idempotencyKey: key('q') }), { providerRef: r.result!.providerRef!, paymentId: `pay_${k}` }); need(s.amount?.amountMinor === c.amountMinor && s.amount.currency === c.currency, `${c.currency}: amount changed to ${JSON.stringify(s.amount)}`); }
    }
  } },

  { id: 'hosted_checkout.session', capability: 'hosted_checkout', title: 'hosted checkout returns a valid redirect action', async run(d) {
    const p = d.create().adapter.ports.hosted_checkout!; const k = key('hc');
    const s = await p.createHostedCheckout(d.context({ idempotencyKey: k }), testPayment({ amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency, paymentId: `pay_${k}` }));
    need(!!s.providerRef && validateCheckoutAction(s.action).length === 0, `invalid session: ${validateCheckoutAction(s.action).join(', ')}`);
  } },
  { id: 'embedded_checkout.session', capability: 'embedded_checkout', title: 'embedded/mobile session returns an SDK action without server secrets', async run(d) {
    const p = d.create().adapter.ports.embedded_checkout!; const k = key('emb');
    const s = await p.createEmbeddedSession(d.context({ idempotencyKey: k }), { ...testPayment({ amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency, paymentId: `pay_${k}` }), channel: 'ios' });
    need(validateCheckoutAction(s.action).length === 0, validateCheckoutAction(s.action).join(', '));
    for (const sec of d.knownSecrets) need(!JSON.stringify(s).includes(sec), 'a server credential leaked into the client action');
  } },
  { id: 'authorization.capture', capability: 'capture', title: 'authorise, partial capture; capture above the authorisation refused', async run(d) {
    const inst = d.create(); const p = inst.adapter.ports; if (!p.authorization) notExercised('no authorization port');
    const amt = amountOf(d, 'SUCCEED'); const k = key('auth');
    const a = await p.authorization!.authorize(d.context({ idempotencyKey: k }), testPayment({ amountMinor: amt, currency: d.currency, captureMode: 'MANUAL', paymentId: `pay_${k}` }));
    need(a.outcome === 'SUCCEEDED' && !!a.providerRef, `authorize: ${a.outcome}`);
    const over = await outcome(() => p.capture!.capture(d.context({ idempotencyKey: key('cap-over') }), { providerRef: a.providerRef!, paymentId: `pay_${k}`, amount: { amountMinor: amt + 1, currency: d.currency } }));
    need(over.failureClass === 'DEFINITIVE' || over.failureClass === 'BUSINESS_REJECTION', 'capture above the authorisation was accepted');
    const c = await p.capture!.capture(d.context({ idempotencyKey: key('cap') }), { providerRef: a.providerRef!, paymentId: `pay_${k}`, amount: { amountMinor: amt - 100, currency: d.currency } });
    need(c.outcome === 'SUCCEEDED', `capture: ${c.outcome}`);
  } },
  { id: 'void.authorized', capability: 'void', title: 'void an authorisation; void after capture refused', async run(d) {
    const inst = d.create(); const p = inst.adapter.ports; if (!p.authorization) notExercised('no authorization port');
    const k = key('void'); const a = await p.authorization!.authorize(d.context({ idempotencyKey: k }), testPayment({ amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency, captureMode: 'MANUAL', paymentId: `pay_${k}` }));
    const v = await p.void!.void(d.context({ idempotencyKey: key('v') }), { providerRef: a.providerRef!, paymentId: `pay_${k}` }); need(v.outcome === 'SUCCEEDED', `void: ${v.outcome}`);
    const ref = await succeeded(d, inst);
    const again = await outcome(() => p.void!.void(d.context({ idempotencyKey: key('v2') }), { providerRef: ref, paymentId: 'x' }));
    need(again.failureClass === 'DEFINITIVE', 'void after capture was accepted');
  } },
  { id: 'status_inquiry.captured', capability: 'status_inquiry', title: 'inquiry reports CAPTURED after success, and resolves an UNKNOWN', async run(d) {
    const inst = d.create(); const q = inst.adapter.ports.status_inquiry!;
    const ref = await succeeded(d, inst); const s = await q.inquire(d.context({ idempotencyKey: key('q') }), { providerRef: ref, paymentId: 'x' });
    need(s.state === 'CAPTURED', `got ${s.state}`);
    if (d.amounts.UNKNOWN !== undefined) { const k = key('unk'); await accept(d, inst, d.amounts.UNKNOWN, k); const u = await q.inquire(d.context({ idempotencyKey: key('q2') }), { paymentId: `pay_${k}` }); need(u.state !== 'FAILED' || !!u.failure, 'an UNKNOWN outcome must not be reported FAILED without a provider failure'); }
  } },
  { id: 'refund.cumulative', capability: 'refund', title: 'partial refunds add up; cumulative refund above capture refused', async run(d) {
    const inst = d.create(); const r = inst.adapter.ports.refund!; const amt = amountOf(d, 'SUCCEED'); const ref = await succeeded(d, inst, amt);
    const half = Math.floor(amt / 2); const ctx = (k: string) => d.context({ idempotencyKey: key(k) });
    const a = await r.refund(ctx('r1'), { providerRef: ref, paymentId: 'x', refundId: 'rf1', amount: { amountMinor: half, currency: d.currency }, priorRefundedMinor: 0 }); need(a.outcome === 'SUCCEEDED', `first: ${a.outcome}`);
    const b = await outcome(() => r.refund(ctx('r2'), { providerRef: ref, paymentId: 'x', refundId: 'rf2', amount: { amountMinor: amt - half + 1, currency: d.currency }, priorRefundedMinor: half }));
    need(b.failureClass === 'BUSINESS_REJECTION' || b.failureClass === 'DEFINITIVE', 'refund above the captured amount was accepted');
    const c = await r.refund(ctx('r3'), { providerRef: ref, paymentId: 'x', refundId: 'rf3', amount: { amountMinor: amt - half, currency: d.currency }, priorRefundedMinor: half }); need(c.outcome === 'SUCCEEDED', `rest: ${c.outcome}`);
  } },
  { id: 'refund.idempotent', capability: 'refund', title: 'the same refund key twice refunds once', async run(d) {
    const inst = d.create(); const r = inst.adapter.ports.refund!; const amt = amountOf(d, 'SUCCEED'); const ref = await succeeded(d, inst, amt); const k = key('rk');
    const one = { providerRef: ref, paymentId: 'x', refundId: 'rf', amount: { amountMinor: amt, currency: d.currency }, priorRefundedMinor: 0 };
    const a = await r.refund(d.context({ idempotencyKey: k }), one); const b = await r.refund(d.context({ idempotencyKey: k }), one);
    need(a.providerRef === b.providerRef, 'second refund with the same key created another refund');
  } },
  { id: 'isolation.accounts', capability: 'status_inquiry', title: 'provider account B cannot see or refund account A payments', async run(d) {
    const inst = d.create(); const ref = await succeeded(d, inst, amountOf(d, 'SUCCEED'), 'A');
    const s = await inst.adapter.ports.status_inquiry!.inquire(d.context({ idempotencyKey: key('iso'), account: 'B' }), { providerRef: ref, paymentId: 'x' });
    need(s.state === 'UNKNOWN' && s.amount === undefined, 'account B could read account A payment');
    if (inst.adapter.ports.refund) { const r = await outcome(() => inst.adapter.ports.refund!.refund(d.context({ idempotencyKey: key('iso-r'), account: 'B' }), { providerRef: ref, paymentId: 'x', refundId: 'r', amount: { amountMinor: 1, currency: d.currency }, priorRefundedMinor: 0 })); need(r.failureClass === 'DEFINITIVE', 'account B could refund account A payment'); }
  } },

  { id: 'webhook.valid', capability: 'webhook', title: 'a correctly signed delivery verifies and maps to neutral events', async run(d) {
    const inst = d.create(); if (!inst.nextWebhook) notExercised('driver cannot produce a signed delivery');
    await succeeded(d, inst); const w = await inst.nextWebhook!(); need(!!w, 'no delivery produced');
    const v = inst.adapter.ports.webhook!.verifyWebhook(d.context({ idempotencyKey: key('wh') }), w!); need(v.verified && v.events.length > 0, `not verified: ${!v.verified ? v.reason : 'no events'}`);
    for (const e of v.verified ? v.events : []) need(Number.isSafeInteger(e.amountMinor) && !!e.eventId && !!e.type, 'event missing eventId/type/integer amount');
  } },
  { id: 'webhook.tampered', capability: 'webhook', title: 'a tampered body is refused and never parsed', async run(d) {
    const inst = d.create(); if (!inst.nextWebhook) notExercised('driver cannot produce a signed delivery'); await succeeded(d, inst); const w = await inst.nextWebhook!();
    const v = inst.adapter.ports.webhook!.verifyWebhook(d.context({ idempotencyKey: key('wh') }), tamper({ ...w!, label: 't' })); need(!v.verified, 'tampered body verified');
  } },
  { id: 'webhook.wrong-secret', capability: 'webhook', title: 'a delivery for another account secret is refused', async run(d) {
    const inst = d.create(); if (!inst.nextWebhook || !d.webhookSecretName) notExercised('no webhook secret name or delivery'); await succeeded(d, inst); const w = await inst.nextWebhook!();
    const v = inst.adapter.ports.webhook!.verifyWebhook(d.context({ idempotencyKey: key('wh'), credentialsOverride: { [d.webhookSecretName!]: 'test_only_some_other_secret_value' } }), w!); need(!v.verified, 'verified with the wrong secret');
  } },
  { id: 'webhook.missing-signature', capability: 'webhook', title: 'a delivery without a signature is refused', async run(d) {
    const inst = d.create(); if (!inst.nextWebhook) notExercised('driver cannot produce a signed delivery'); await succeeded(d, inst); const w = await inst.nextWebhook!();
    const v = inst.adapter.ports.webhook!.verifyWebhook(d.context({ idempotencyKey: key('wh') }), { rawBody: w!.rawBody, headers: { 'content-type': 'application/json' }, query: {} }); need(!v.verified, 'unsigned delivery verified');
  } },
  { id: 'webhook.duplicate', capability: 'webhook', title: 'a duplicate delivery yields the same event ids (host dedupes)', async run(d) {
    const inst = d.create(); if (!inst.nextWebhook) notExercised('driver cannot produce a signed delivery'); await succeeded(d, inst); const w = (await inst.nextWebhook!())!;
    const ctx = d.context({ idempotencyKey: key('wh') }); const a = inst.adapter.ports.webhook!.verifyWebhook(ctx, w); const b = inst.adapter.ports.webhook!.verifyWebhook(ctx, { ...w });
    need(a.verified && b.verified && a.events.map((e) => e.eventId).join() === b.events.map((e) => e.eventId).join(), 'event ids differ between identical deliveries');
  } },
  { id: 'webhook.stale', capability: 'webhook', title: 'a stale timestamp is refused when the scheme carries one', async run(d) {
    const inst = d.create(); if (inst.adapter.manifest.webhooks.replayProtection !== 'TIMESTAMP') notExercised('scheme has no timestamp (dedupe by event id instead)');
    if (!inst.nextWebhook) notExercised('driver cannot produce a signed delivery'); await succeeded(d, inst); const w = (await inst.nextWebhook!())!;
    const late = d.context({ idempotencyKey: key('wh') }); const v = inst.adapter.ports.webhook!.verifyWebhook({ ...late, now: () => new Date(Date.now() + 3600_000 * 24 * 365) }, w);
    need(!v.verified && v.reason === 'STALE_TIMESTAMP', `got ${v.verified ? 'verified' : v.reason}`);
  } },

  { id: 'token_charge.cit-mit', capability: 'token_charge', title: 'CIT charge with a saved token; MIT without network transaction id refused', async run(d) {
    const inst = d.create(); if (!inst.enrolToken) notExercised('driver cannot enrol a token'); const tok = await inst.enrolToken!(d.context({ idempotencyKey: key('enr') }));
    const p = inst.adapter.ports.token_charge!; const k = key('cit');
    const cit = await p.chargeToken(d.context({ idempotencyKey: k }), { paymentId: `pay_${k}`, attemptId: 'a', providerToken: tok, amount: { amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency }, initiator: 'CIT', captureMode: 'AUTO' });
    need(cit.outcome === 'SUCCEEDED', `CIT: ${cit.outcome}`);
    const mit = await outcome(() => p.chargeToken(d.context({ idempotencyKey: key('mit') }), { paymentId: 'pm', attemptId: 'a', providerToken: tok, amount: { amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency }, initiator: 'MIT', mitReason: 'RECURRING', captureMode: 'AUTO' }));
    need(mit.failureClass === 'DEFINITIVE', 'MIT without network transaction id accepted');
  } },
  { id: 'payout.lifecycle', capability: 'payout', title: 'payout starts SUBMITTED (not evidence of receipt) and reaches a confirmed or failed state by inquiry', async run(d) {
    const p = d.create().adapter.ports.payout!; const s = await p.submitPayout(d.context({ idempotencyKey: key('po') }), { payoutId: 'po1', amount: { amountMinor: amountOf(d, 'SUCCEED'), currency: d.currency }, beneficiaryRef: 'ben_test', reference: 'ref' });
    need(s.status === 'SUBMITTED' || s.status === 'PROCESSING', `initial ${s.status}`);
    let st = s.status; for (let i = 0; i < 5 && (st === 'SUBMITTED' || st === 'PROCESSING'); i++) st = (await p.payoutStatus(d.context({ idempotencyKey: key('pos') }), { providerPayoutRef: s.providerPayoutRef })).status;
    need(['CONFIRMED', 'FAILED', 'RETURNED'].includes(st), `stuck at ${st}`);
  } },
  { id: 'health.reports', capability: 'health', title: 'health answers UP, DEGRADED or DOWN', async run(d) { const h = await d.create().adapter.ports.health!.health(d.context({ idempotencyKey: key('h') })); need(['UP', 'DEGRADED', 'DOWN'].includes(h.status) && !!h.checkedAt, 'bad health answer'); } },
  { id: 'redaction.errors', capability: 'manifest', title: 'errors and results never contain credential values', async run(d) {
    const inst = d.create(); const seen: string[] = [];
    for (const s of ['DECLINE', 'UNAVAILABLE', 'UNKNOWN'] as const) { if (d.amounts[s] === undefined) continue; const r = await accept(d, inst, d.amounts[s]!); seen.push(JSON.stringify(r.result ?? null), r.error instanceof Error ? `${r.error.message}|${JSON.stringify(r.error)}` : String(r.error)); }
    if (!seen.length) notExercised('no failure scenarios');
    for (const k of d.knownSecrets) need(!seen.some((x) => x.includes(k)), 'a credential value appears in an error or result');
  } },
  { id: 'errors.normalised', capability: 'manifest', title: 'thrown errors are PayProviderError with a failure class', async run(d) {
    if (d.amounts.UNAVAILABLE === undefined) notExercised('no UNAVAILABLE scenario');
    const r = await accept(d, d.create(), d.amounts.UNAVAILABLE!); need(r.error instanceof PayProviderError, 'not a PayProviderError');
  } },
];

const CAP_OF_CHECK = (c: Check): CapabilityId | 'manifest' => c.capability;
/** Capabilities a check needs besides its own (so it is UNSUPPORTED rather than failing when the manifest declares them unsupported). */
const ALSO_NEEDS: Record<string, CapabilityId[]> = { 'authorization.capture': ['authorization'], 'void.authorized': ['authorization'], 'refund.cumulative': ['acceptance'], 'refund.idempotent': ['acceptance'], 'status_inquiry.captured': ['acceptance'], 'isolation.accounts': ['acceptance'], 'token_charge.cit-mit': ['saved_method'] };

export const CONTRACT_CHECK_IDS: readonly string[] = CHECKS.map((c) => c.id);

export async function runContractCheck(d: ContractDriver, id: string): Promise<CheckResult> {
  const c = CHECKS.find((x) => x.id === id); if (!c) throw new Error(`unknown check ${id}`);
  const m = d.create().adapter.manifest; const supported = new Set(m.capabilities.map((x) => x.id));
  const base = { id: c.id, capability: CAP_OF_CHECK(c), title: c.title };
  const needed = [...(c.capability === 'manifest' ? [] : [c.capability]), ...(ALSO_NEEDS[c.id] ?? [])];
  const missing = needed.filter((x) => !supported.has(x));
  if (missing.length) { const why = m.unsupported.filter((u) => missing.includes(u.id)).map((u) => `${u.id}: ${u.reason}`).join('; '); return { ...base, status: 'UNSUPPORTED', detail: why || `not declared: ${missing.join(', ')}` }; }
  try { await c.run(d); return { ...base, status: 'PASS' }; } catch (e) {
    if (e instanceof NotExercised) return { ...base, status: 'NOT_EXERCISED', detail: e.message };
    return { ...base, status: 'FAIL', detail: e instanceof Error ? e.message : String(e) };
  }
}

export async function runProviderContract(d: ContractDriver): Promise<ContractReport> {
  const results: CheckResult[] = []; for (const id of CONTRACT_CHECK_IDS) results.push(await runContractCheck(d, id));
  const counts = { PASS: 0, FAIL: 0, UNSUPPORTED: 0, NOT_EXERCISED: 0 } as Record<CheckStatus, number>; for (const r of results) counts[r.status]++;
  const m = d.create().adapter.manifest;
  return { driver: d.name, providerId: m.providerId, adapterVersion: m.adapterVersion, mode: d.mode, results, counts, ok: counts.FAIL === 0 };
}

/** Register one test per check on any describe/it runner. NOT_EXERCISED and UNSUPPORTED pass the test but are printed, never hidden. */
export function defineProviderContractSuite(t: { describe: (n: string, f: () => void) => void; it: (n: string, f: () => Promise<void>) => void }, d: ContractDriver, log: (s: string) => void = () => undefined): void {
  t.describe(`provider contract: ${d.name}`, () => {
    for (const id of CONTRACT_CHECK_IDS) t.it(id, async () => {
      const r = await runContractCheck(d, id);
      if (r.status === 'FAIL') throw new Error(`${r.id}: ${r.detail}`);
      if (r.status !== 'PASS') log(`[${r.status}] ${r.id}: ${r.detail ?? ''}`);
    });
  });
}

/** Markdown table of a report (for certification evidence). */
export function formatContractReport(r: ContractReport): string {
  const head = `### Contract report: ${r.providerId} ${r.adapterVersion} (${r.mode}, driver ${r.driver})\n\nPASS ${r.counts.PASS}, FAIL ${r.counts.FAIL}, UNSUPPORTED ${r.counts.UNSUPPORTED}, NOT_EXERCISED ${r.counts.NOT_EXERCISED}\n\n| Check | Capability | Status | Detail |\n|---|---|---|---|\n`;
  return head + r.results.map((x) => `| ${x.id} | ${x.capability} | ${x.status} | ${(x.detail ?? '').replace(/\|/g, '/')} |`).join('\n') + '\n';
}
