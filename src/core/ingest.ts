import { SqliteError } from 'better-sqlite3';
import { generateId } from './ids';
import { eventTypeMatchesAny } from './matcher';
import { config } from '../config';
import type { Event } from '../types/event';
import type { Delivery } from '../types/delivery';
import type { EventsRepo } from '../repos/events.repo';
import type { SubscriptionsRepo } from '../repos/subscriptions.repo';
import type { DeliveriesRepo } from '../repos/deliveries.repo';
import { logger } from '../logger';

interface IngestInput {
  type: string;
  payload: unknown;
  idempotencyKey?: string | null;
}

interface IngestResult {
  event: Event;
  deduped: boolean;
  deliveries: Delivery[];
  matched_subscription_ids: number[];
}

/**
 * The ingest pipeline:
 *   1. Persist the event (or return existing if idempotency key collides)
 *   2. Find active subscriptions whose filters match
 *   3. Create one delivery row per match (queued for the worker)
 *
 * Returns the event + list of created deliveries. The HTTP layer wraps
 * this in 202 (new) or 200 (deduped).
 */
export async function ingestEvent(
  input: IngestInput,
  repos: {
    events: EventsRepo;
    subs: SubscriptionsRepo;
    deliveries: DeliveriesRepo;
  },
): Promise<IngestResult> {
  const idempotencyKey = input.idempotencyKey ?? null;

  // Step 1: persist event, atomic dedup via partial unique index.
  let event: Event;
  let deduped = false;

  try {
    event = await repos.events.create({
      id: generateId('evt'),
      type: input.type,
      payload: input.payload,
      idempotency_key: idempotencyKey,
    });
  } catch (err) {
    if (isUniqueViolation(err) && idempotencyKey) {
      const existing = await repos.events.findByIdempotencyKey(idempotencyKey);
      if (!existing) throw err; // shouldn't happen, but safe-guard
      event = existing;
      deduped = true;
      // Dedupe hit: do NOT re-fan-out. We already created deliveries for this event.
      return { event, deduped: true, deliveries: [], matched_subscription_ids: [] };
    }
    throw err;
  }

  // Step 2: match active subscriptions.
  const allActive = await repos.subs.listActive();
  const matched = allActive.filter((s) => eventTypeMatchesAny(s.event_types, event.type));

  // Step 3: fan out — one delivery row per match.
  const deliveries: Delivery[] = [];
  for (const sub of matched) {
    const del = await repos.deliveries.create({
      id: generateId('del'),
      event_id: event.id,
      subscription_id: sub.id,
      max_attempts: config.MAX_ATTEMPTS,
    });
    deliveries.push(del);
  }

  logger.info('Event ingested', {
    event_id: event.id,
    type: event.type,
    matched: matched.length,
    deduped,
  });

  return {
    event,
    deduped: false,
    deliveries,
    matched_subscription_ids: matched.map((s) => s.id),
  };
}

function isUniqueViolation(err: unknown): boolean {
  if (err instanceof SqliteError) {
    return err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT';
  }
  return false;
}
