/** The contract driver for the synthetic reference provider: the template for a real provider's sandbox driver. */
import { createReferenceProvider, kxrefAmount } from '../reference/adapter';
import type { ContractDriver } from './contract';
import { fixedClock, testContext, testSecret } from './fixtures';

export function referenceContractDriver(): ContractDriver {
  const clock = fixedClock();
  const creds = { A: { KXREF_API_KEY: testSecret('kxref_api_a'), KXREF_WEBHOOK_SECRET: testSecret('kxref_whsec_a') }, B: { KXREF_API_KEY: testSecret('kxref_api_b'), KXREF_WEBHOOK_SECRET: testSecret('kxref_whsec_b') } };
  return {
    name: 'kxref-simulated', mode: 'SIMULATED', currency: 'EGP',
    create() {
      const { adapter, control } = createReferenceProvider({ now: clock.now });
      return {
        adapter,
        async nextWebhook() { const d = control.drainDeliveries(); const x = d[d.length - 1]; return x ? { rawBody: x.rawBody, headers: x.headers } : undefined; },
        async payerCompletes(ref) { control.payerCompletes(ref); },
        async enrolToken(ctx) { const s = await adapter.ports.saved_method!.startEnrolment(ctx, { customerRef: 'cust_test', methodFamily: 'card', returnUrl: 'https://return.test.invalid', notificationUrl: 'https://notify.test.invalid' }); return control.completeEnrolment(s.providerRef); },
        chargesFor: (pid) => control.chargesFor(pid),
      };
    },
    context: ({ idempotencyKey, account = 'A', credentialsOverride }) => testContext({ idempotencyKey, providerAccountId: `acct_kxref_${account}`, credentials: { ...creds[account], ...(credentialsOverride ?? {}) }, clock }),
    amounts: { SUCCEED: kxrefAmount('SUCCEED', 15000), DECLINE: kxrefAmount('DECLINE'), PENDING: kxrefAmount('PENDING'), UNKNOWN: kxrefAmount('UNKNOWN'), UNAVAILABLE: kxrefAmount('UNAVAILABLE'), CHALLENGE: kxrefAmount('CHALLENGE'), CUSTOMER_CANCEL: kxrefAmount('CUSTOMER_CANCEL'), RETRYABLE: kxrefAmount('RETRYABLE') },
    webhookSecretName: 'KXREF_WEBHOOK_SECRET',
    precisionCurrencies: [{ currency: 'KWD', amountMinor: 12500 }, { currency: 'JPY', amountMinor: 1500 }],
    knownSecrets: [...Object.values(creds.A), ...Object.values(creds.B)],
  };
}
