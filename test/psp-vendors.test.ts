import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PAYMOB_HMAC_FIELDS, paymobHmac, verifyPaymobHmac, paymobRefundBody, paymobTransactionIdFromInquiry,
  fawryCallbackSignature, verifyFawryCallback, fawryRefundBody,
} from '../src/psp-vendors/index';

// Expected values are recomputed here from the vendors' documented rules, independently of the implementation.
describe('psp-vendors: Paymob (ADR-096 G-01)', () => {
  const obj = { amount_cents: 15000, created_at: '2026-11-30T10:00:00', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 55, integration_id: 4321, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 9 }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true };
  it('HMAC-SHA512 over the documented field concatenation', () => {
    const dig = (o: any, p: string) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
    const s = PAYMOB_HMAC_FIELDS.map((f) => { const v = dig(obj, f); return v === undefined || v === null ? '' : String(v); }).join('');
    expect(paymobHmac('hs', obj)).toBe(createHmac('sha512', 'hs').update(s, 'utf8').digest('hex'));
  });
  it('verifies a good HMAC case-insensitively and rejects a bad, empty or missing one', () => {
    const h = paymobHmac('hs', obj);
    expect(verifyPaymobHmac('hs', obj, h.toUpperCase())).toBe(true);
    expect(verifyPaymobHmac('hs', obj, 'bad')).toBe(false);
    expect(verifyPaymobHmac('', obj, h)).toBe(false);
    expect(verifyPaymobHmac('other', obj, h)).toBe(false);
  });
  it('refund body is in piasters with a numeric transaction id', () => {
    expect(paymobRefundBody('77', 1500)).toEqual({ transaction_id: 77, amount_cents: 1500 });
    expect(paymobTransactionIdFromInquiry({ id: 5 })).toBe('5');
    expect(paymobTransactionIdFromInquiry({ data: { id: 6 } })).toBe('6');
    expect(() => paymobTransactionIdFromInquiry({})).toThrow();
  });
});

describe('psp-vendors: Fawry (ADR-096 G-01)', () => {
  const body = { fawryRefNumber: '9911', merchantRefNumber: 'pay_1', paymentAmount: 150, orderAmount: 150, orderStatus: 'PAID', paymentMethod: 'PAYATFAWRY', paymentRefrenceNumber: '7788' };
  const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
  it('callback v2 signature is sha256 of the documented concatenation with amounts at 2 dp', () => {
    expect(fawryCallbackSignature('sk', body)).toBe(sha('9911pay_1150.00150.00PAIDPAYATFAWRY7788sk'));
  });
  it('verifies a signed callback and rejects a tampered one', () => {
    const signed = JSON.stringify({ ...body, messageSignature: fawryCallbackSignature('sk', body) });
    expect(verifyFawryCallback('sk', signed)).not.toBeNull();
    expect(verifyFawryCallback('sk', JSON.stringify({ ...body, paymentAmount: 1, messageSignature: fawryCallbackSignature('sk', body) }))).toBeNull();
    expect(verifyFawryCallback('wrong', signed)).toBeNull();
  });
  it('refund amount is in pounds at 2 dp and signed', () => {
    const r = fawryRefundBody({ merchantCode: 'MC1', secureKey: 'sk', fawryRefNumber: '9911', amountMinor: 1500, reason: 'r' }) as any;
    expect(r.refundAmount).toBe(15);
    expect(r.signature).toBe(sha('MC19911' + '15.00' + 'r' + 'sk'));
  });
});
