import { describe, it, expect } from 'vitest';
import { sign, verify } from '../../src/core/signer';

const SECRET = 'super-shared-secret-1234';

describe('signer', () => {
  it('produces a header in the Stripe-style format', () => {
    const header = sign(SECRET, 1000, '{"foo":"bar"}');
    expect(header).toMatch(/^t=1000,v1=[a-f0-9]{64}$/);
  });

  it('verifies a fresh signature', () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = '{"event":"order.created"}';
    const header = sign(SECRET, ts, body);
    expect(verify(SECRET, header, body)).toBe(true);
  });

  it('rejects when secret is wrong', () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = '{"x":1}';
    const header = sign(SECRET, ts, body);
    expect(verify('different-secret-xyz', header, body)).toBe(false);
  });

  it('rejects when body is tampered', () => {
    const ts = Math.floor(Date.now() / 1000);
    const header = sign(SECRET, ts, '{"x":1}');
    expect(verify(SECRET, header, '{"x":2}')).toBe(false);
  });

  it('rejects when timestamp is outside tolerance (replay)', () => {
    const oldTs = Math.floor(Date.now() / 1000) - 600; // 10 min ago
    const body = '{"x":1}';
    const header = sign(SECRET, oldTs, body);
    expect(verify(SECRET, header, body, { toleranceSec: 60 })).toBe(false);
  });

  it('rejects malformed header', () => {
    expect(verify(SECRET, 'not-a-header', '{}')).toBe(false);
    expect(verify(SECRET, 't=1000', '{}')).toBe(false);
    expect(verify(SECRET, 'v1=abc', '{}')).toBe(false);
  });
});
