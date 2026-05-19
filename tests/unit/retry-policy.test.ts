import { describe, it, expect } from 'vitest';
import { classify } from '../../src/core/retry-policy';

describe('classify', () => {
  it('2xx → success', () => {
    expect(classify(200, null)).toBe('success');
    expect(classify(201, null)).toBe('success');
    expect(classify(204, null)).toBe('success');
  });

  it('5xx → retry', () => {
    expect(classify(500, null)).toBe('retry');
    expect(classify(502, null)).toBe('retry');
    expect(classify(503, null)).toBe('retry');
  });

  it('408 and 429 → retry (special cases per spec)', () => {
    expect(classify(408, null)).toBe('retry');
    expect(classify(429, null)).toBe('retry');
  });

  it('other 4xx → permanent fail', () => {
    expect(classify(400, null)).toBe('fail');
    expect(classify(401, null)).toBe('fail');
    expect(classify(403, null)).toBe('fail');
    expect(classify(404, null)).toBe('fail');
    expect(classify(410, null)).toBe('fail');
    expect(classify(422, null)).toBe('fail');
  });

  it('network/timeout error → retry', () => {
    expect(classify(null, new Error('ECONNRESET'))).toBe('retry');
    expect(classify(null, new Error('timeout after 10000ms'))).toBe('retry');
  });

  it('unknown status without error → retry (defensive)', () => {
    expect(classify(null, null)).toBe('retry');
  });
});
