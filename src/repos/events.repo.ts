import { BaseRepo } from './base.repo';
import type { Db } from '../db/connection';
import type { Event, EventRow } from '../types/event';

export interface EventDeliveryStats {
  delivered: number;
  failed: number;
  pending: number;
  in_flight: number;
}

export class EventsRepo extends BaseRepo<EventRow> {
  constructor(db: Db) {
    super(db, 'events', 'id');
  }

  // ───────────── Domain reads ─────────────

  async getOne(id: string): Promise<Event | null> {
    const row = await this.findById(id);
    return row ? this.toDomain(row) : null;
  }

  async findByIdempotencyKey(key: string): Promise<Event | null> {
    const row = await this.findOne({ idempotency_key: key });
    return row ? this.toDomain(row) : null;
  }

  async listRecent(limit = 50): Promise<Event[]> {
    const rows = await this.findMany({}, { orderBy: 'received_at', orderDir: 'DESC', limit });
    return rows.map((r) => this.toDomain(r));
  }

  async getDeliveryStats(eventId: string): Promise<EventDeliveryStats> {
    const rows = await this.raw<{ status: string; c: number }>(
      `SELECT status, COUNT(*) as c FROM deliveries WHERE event_id = ? GROUP BY status`,
      [eventId],
    );
    return rowsToStats(rows);
  }

  /**
   * Batched version of getDeliveryStats — one query for many events instead of
   * N. The dashboard event list and the JSON list endpoint use this to avoid
   * N+1.
   *
   * Returns a Map keyed by event_id. Events with no deliveries (no rows) get
   * the zero stats from `emptyStats()`.
   */
  async getDeliveryStatsBatch(eventIds: string[]): Promise<Map<string, EventDeliveryStats>> {
    const out = new Map<string, EventDeliveryStats>();
    for (const id of eventIds) out.set(id, emptyStats());
    if (eventIds.length === 0) return out;

    const placeholders = eventIds.map(() => '?').join(',');
    const rows = await this.raw<{ event_id: string; status: string; c: number }>(
      `SELECT event_id, status, COUNT(*) as c
         FROM deliveries
        WHERE event_id IN (${placeholders})
        GROUP BY event_id, status`,
      eventIds,
    );
    const perEvent = new Map<string, Array<{ status: string; c: number }>>();
    for (const r of rows) {
      const arr = perEvent.get(r.event_id) ?? [];
      arr.push({ status: r.status, c: r.c });
      perEvent.set(r.event_id, arr);
    }
    for (const [eventId, statusRows] of perEvent.entries()) {
      out.set(eventId, rowsToStats(statusRows));
    }
    return out;
  }

  // ───────────── Domain writes ─────────────

  /**
   * Insert; throws if idempotency_key collides (caller catches and retrieves existing).
   */
  async create(input: { id: string; type: string; payload: unknown; idempotency_key: string | null }): Promise<Event> {
    const row = await this.insert({
      id: input.id,
      type: input.type,
      payload: JSON.stringify(input.payload),
      idempotency_key: input.idempotency_key,
    });
    return this.toDomain(row);
  }

  // ───────────── Mapper ─────────────

  private toDomain(row: EventRow): Event {
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload);
    } catch {
      payload = row.payload;
    }
    return {
      id: row.id,
      type: row.type,
      payload,
      idempotency_key: row.idempotency_key,
      received_at: row.received_at,
    };
  }
}

// ───────────── Stats helpers ─────────────

function emptyStats(): EventDeliveryStats {
  return { delivered: 0, failed: 0, pending: 0, in_flight: 0 };
}

function rowsToStats(rows: Array<{ status: string; c: number }>): EventDeliveryStats {
  const stats = emptyStats();
  const indexable = stats as unknown as Record<string, number>;
  for (const r of rows) {
    if (r.status in stats) indexable[r.status] = r.c;
  }
  return stats;
}
