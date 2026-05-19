/**
 * Glob matching for event-type filters.
 *
 * Rules:
 *   - "*" alone matches every event type
 *   - Exact match works (e.g. "order.created" == "order.created")
 *   - "*" inside a pattern matches a single segment (no dots)
 *       "order.*" matches "order.created" but NOT "order.created.refund"
 *       "*.created" matches "order.created" and "user.created"
 *
 * No multi-segment glob; intentionally simple per DECISIONS.md.
 */
export function matchesEventType(filter: string, eventType: string): boolean {
  if (filter === '*') return true;
  if (filter === eventType) return true;
  if (!filter.includes('*')) return false;

  const pattern =
    '^' +
    filter
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')  // escape regex special chars (incl. ".")
      .replace(/\*/g, '[^.]+') +              // "*" → one segment, no dots
    '$';
  return new RegExp(pattern).test(eventType);
}

export function eventTypeMatchesAny(filters: string[], eventType: string): boolean {
  return filters.some((f) => matchesEventType(f, eventType));
}
