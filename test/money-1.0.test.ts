import { describe, expect, it } from 'vitest';
import { allocate, allocateFee, computeFee, currencyExponent, divideRounded, formatMajor, MoneyError, parseMajor, percentOf, UnknownCurrencyError } from '../src/index';
import { seededRandom as rnd } from '../src/testkit/fixtures';

describe('ISO 4217 money (no floats)', () => {
  it('knows zero-, two-, three- and four-decimal currencies and refuses unknown or lower-case codes', () => {
    expect(currencyExponent('JPY')).toBe(0); expect(currencyExponent('EGP')).toBe(2); expect(currencyExponent('KWD')).toBe(3); expect(currencyExponent('CLF')).toBe(4);
    expect(() => currencyExponent('egp')).toThrow(UnknownCurrencyError); expect(() => currencyExponent('XXX')).toThrow(UnknownCurrencyError);
  });
  it('parses and formats in the currency exponent, refusing lost precision', () => {
    expect(parseMajor('150.5', 'EGP').amountMinor).toBe(15050);
    expect(parseMajor('1.250', 'KWD').amountMinor).toBe(1250);
    expect(parseMajor('100', 'JPY').amountMinor).toBe(100);
    expect(() => parseMajor('1.5', 'JPY')).toThrow(MoneyError);
    expect(() => parseMajor('0.001', 'EGP')).toThrow(/precision/);
    expect(parseMajor('0.0010', 'KWD').amountMinor).toBe(1);
    expect(formatMajor({ amountMinor: 1250, currency: 'KWD' })).toBe('1.250');
    expect(formatMajor({ amountMinor: 100, currency: 'JPY' })).toBe('100');
    expect(formatMajor({ amountMinor: -5, currency: 'EGP' })).toBe('-0.05');
    expect(() => parseMajor('1e3', 'EGP')).toThrow(MoneyError);
  });
  it('rounds explicitly: HALF_EVEN, HALF_UP, DOWN, UP, symmetric for negatives', () => {
    expect(divideRounded(25n, 10n, 'HALF_EVEN')).toBe(2n); expect(divideRounded(35n, 10n, 'HALF_EVEN')).toBe(4n);
    expect(divideRounded(25n, 10n, 'HALF_UP')).toBe(3n); expect(divideRounded(-25n, 10n, 'HALF_UP')).toBe(-3n);
    expect(divideRounded(21n, 10n, 'UP')).toBe(3n); expect(divideRounded(29n, 10n, 'DOWN')).toBe(2n);
    expect(percentOf({ amountMinor: 10050, currency: 'EGP' }, 250).amountMinor).toBe(251); // 251.25 -> 251
    expect(percentOf({ amountMinor: 10100, currency: 'EGP' }, 250, 'HALF_EVEN').amountMinor).toBe(252); // 252.5 -> 252
    expect(percentOf({ amountMinor: 10100, currency: 'EGP' }, 250, 'HALF_UP').amountMinor).toBe(253);
  });
  it('allocates exactly, deterministically, with ties to the lower index (property over 500 seeded cases)', () => {
    expect(allocate({ amountMinor: 100, currency: 'EGP' }, [1, 1, 1]).map((m) => m.amountMinor)).toEqual([34, 33, 33]);
    expect(allocate({ amountMinor: -100, currency: 'EGP' }, [1, 1, 1]).map((m) => m.amountMinor)).toEqual([-34, -33, -33]);
    expect(allocate({ amountMinor: 5, currency: 'JPY' }, [0, 3, 0, 1]).map((m) => m.amountMinor)).toEqual([0, 4, 0, 1]);
    const r = rnd(2026);
    for (let i = 0; i < 500; i++) {
      const total = Math.floor(r() * 1e9); const n = 1 + Math.floor(r() * 7); const w: number[] = Array.from({ length: n }, () => Math.floor(r() * 1000));
      if (!w.some((x) => x > 0)) w[0] = 1;
      const parts = allocate({ amountMinor: total, currency: 'KWD' }, w);
      expect(parts.reduce((a, p) => a + p.amountMinor, 0)).toBe(total);
      parts.forEach((p, j) => { if (w[j] === 0) expect(p.amountMinor).toBe(0); });
      expect(allocate({ amountMinor: total, currency: 'KWD' }, w)).toEqual(parts);
    }
    expect(() => allocate({ amountMinor: 1, currency: 'EGP' }, [0, 0])).toThrow(MoneyError);
    expect(() => allocate({ amountMinor: 1.5, currency: 'EGP' }, [1])).toThrow(MoneyError);
  });
  it('computes fees with min, cap and tax, and splits a fee across lines exactly', () => {
    const f = computeFee({ amountMinor: 100000, currency: 'EGP' }, { percentBps: 275, fixedMinor: 300, taxBps: 1400 });
    expect(f.fee.amountMinor).toBe(3050); expect(f.tax.amountMinor).toBe(427); expect(f.total.amountMinor).toBe(3477); expect(f.net.amountMinor).toBe(96523);
    expect(computeFee({ amountMinor: 100, currency: 'EGP' }, { percentBps: 100, fixedMinor: 0, minMinor: 50 }).fee.amountMinor).toBe(50);
    expect(computeFee({ amountMinor: 10_000_000, currency: 'EGP' }, { percentBps: 100, fixedMinor: 0, capMinor: 5000 }).fee.amountMinor).toBe(5000);
    const parts = allocateFee({ amountMinor: 101, currency: 'EGP' }, [{ amountMinor: 1000, currency: 'EGP' }, { amountMinor: 2000, currency: 'EGP' }]);
    expect(parts.map((p) => p.amountMinor)).toEqual([34, 67]);
    expect(() => allocateFee({ amountMinor: 1, currency: 'EGP' }, [{ amountMinor: 1, currency: 'USD' }])).toThrow(/mismatch|USD/);
  });
});
