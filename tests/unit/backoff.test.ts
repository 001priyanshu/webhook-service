import { describe, it, expect } from 'vitest';
import { nextDelayMs } from '../../src/core/backoff';

describe('nextDelayMs', () => {
  it('roughly exponential growth between attempts', () => {
    // Run many trials to smooth out jitter
    const avg = (n: number) => {
      let sum = 0;
      for (let i = 0; i < 20; i++) sum += nextDelayMs(n);
      return sum / 20;
    };
    const a1 = avg(1);
    const a2 = avg(2);
    const a3 = avg(3);
    expect(a2).toBeGreaterThan(a1);
    expect(a3).toBeGreaterThan(a2);
    // attempt 2 should be roughly 2x attempt 1 (allowing slack for jitter avg)
    expect(a2 / a1).toBeGreaterThan(1.5);
  });

  it('attempt 1 is base + jitter (~30s)', () => {
    const ms = nextDelayMs(1);
    expect(ms).toBeGreaterThanOrEqual(30_000);
    expect(ms).toBeLessThanOrEqual(60_000); // 30s base + up to 30s jitter
  });

  it('caps at 1 hour + jitter regardless of attempt count', () => {
    const ms = nextDelayMs(100);
    expect(ms).toBeLessThanOrEqual((3600 + 30) * 1000);
  });

  it('treats attempt < 1 as attempt 1', () => {
    const ms = nextDelayMs(0);
    expect(ms).toBeGreaterThanOrEqual(30_000);
    expect(ms).toBeLessThanOrEqual(60_000);
  });
});
