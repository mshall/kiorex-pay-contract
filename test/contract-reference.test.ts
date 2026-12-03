import { describe, expect, it } from 'vitest';
import { defineProviderContractSuite, formatContractReport, referenceContractDriver, runProviderContract } from '../src/testkit';

defineProviderContractSuite({ describe, it }, referenceContractDriver());

describe('reference provider contract report', () => {
  it('passes every check with nothing NOT_EXERCISED (the reference implements every port)', async () => {
    const r = await runProviderContract(referenceContractDriver());
    if (!r.ok || r.counts.NOT_EXERCISED) console.log(formatContractReport(r));
    expect(r.counts.FAIL).toBe(0);
    expect(r.counts.UNSUPPORTED).toBe(0);
    expect(r.results.filter((x) => x.status === 'NOT_EXERCISED').map((x) => x.id)).toEqual([]);
  });
});
