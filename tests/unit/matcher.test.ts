import { describe, it, expect } from 'vitest';
import { matchesEventType, eventTypeMatchesAny } from '../../src/core/matcher';

describe('matchesEventType', () => {
  it('exact match', () => {
    expect(matchesEventType('order.created', 'order.created')).toBe(true);
  });

  it('exact non-match', () => {
    expect(matchesEventType('order.created', 'order.refunded')).toBe(false);
  });

  it('pure * matches everything', () => {
    expect(matchesEventType('*', 'anything')).toBe(true);
    expect(matchesEventType('*', 'order.created.refund')).toBe(true);
    expect(matchesEventType('*', '')).toBe(true);
  });

  it('order.* matches single segment after order.', () => {
    expect(matchesEventType('order.*', 'order.created')).toBe(true);
    expect(matchesEventType('order.*', 'order.refunded')).toBe(true);
    expect(matchesEventType('order.*', 'user.created')).toBe(false);
  });

  it('order.* does NOT match multi-segment', () => {
    expect(matchesEventType('order.*', 'order.created.refund')).toBe(false);
  });

  it('*.created matches across resources', () => {
    expect(matchesEventType('*.created', 'order.created')).toBe(true);
    expect(matchesEventType('*.created', 'user.created')).toBe(true);
    expect(matchesEventType('*.created', 'order.refunded')).toBe(false);
  });

  it('no wildcard, no exact = false (avoids accidental partial matches)', () => {
    expect(matchesEventType('order', 'order.created')).toBe(false);
    expect(matchesEventType('order.create', 'order.created')).toBe(false);
  });
});

describe('eventTypeMatchesAny', () => {
  it('matches if any filter matches', () => {
    expect(eventTypeMatchesAny(['user.*', 'order.created'], 'order.created')).toBe(true);
    expect(eventTypeMatchesAny(['user.*', 'order.created'], 'user.deleted')).toBe(true);
  });

  it('no matches returns false', () => {
    expect(eventTypeMatchesAny(['user.*'], 'order.created')).toBe(false);
  });

  it('empty filter list returns false', () => {
    expect(eventTypeMatchesAny([], 'order.created')).toBe(false);
  });
});
