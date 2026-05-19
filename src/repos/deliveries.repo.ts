import { BaseRepo } from './base.repo';
import type { Db } from '../db/connection';
import type { Delivery, DeliveryStatus } from '../types/delivery';

export class DeliveriesRepo extends BaseRepo<Delivery> {
  constructor(db: Db) {
    super(db, 'deliveries', 'id');
  }

  // ───────────── Domain writes ─────────────

  /**
   * Create one delivery row. Status defaults to 'pending' and next_attempt_at=now,
   * so the worker picks it up on its next tick.
   */
  async create(input: {
    id: string;
    event_id: string;
    subscription_id: number;
    max_attempts: number;
  }): Promise<Delivery> {
    return this.insert({
      id: input.id,
      event_id: input.event_id,
      subscription_id: input.subscription_id,
      status: 'pending',
      attempts: 0,
      max_attempts: input.max_attempts,
      next_attempt_at: nowIso(),
      leased_until: null,
    });
  }

  /**
   * Atomically claim the oldest pending delivery whose next_attempt_at <= now.
   * The whole select+update happens in a single statement so two workers
   * can never claim the same row.
   *
   * Returns the claimed row (with status='in_flight', attempts incremented),
   * or null if no work is available.
   */
  async claimOne(leaseMs: number): Promise<Delivery | null> {
    const leasedUntil = isoFromNow(leaseMs);
    return this.rawOne<Delivery>(
      `UPDATE deliveries
         SET status = 'in_flight',
             leased_until = ?,
             attempts = attempts + 1,
             updated_at = datetime('now')
       WHERE id = (
         SELECT id FROM deliveries
          WHERE status = 'pending'
            AND next_attempt_at <= datetime('now')
          ORDER BY next_attempt_at ASC
          LIMIT 1
       )
       RETURNING *`,
      [leasedUntil],
    );
  }

  /**
   * Crash recovery: rows left as 'in_flight' past their lease are reset
   * to 'pending'. Called once at startup.
   */
  async resetStaleLeases(): Promise<number> {
    const r = await this.execute(
      `UPDATE deliveries
         SET status = 'pending',
             leased_until = NULL,
             updated_at = datetime('now')
       WHERE status = 'in_flight'
         AND (leased_until IS NULL OR leased_until < datetime('now'))`,
      [],
    );
    return r.changes;
  }

  async markDelivered(id: string): Promise<void> {
    await this.execute(
      `UPDATE deliveries
         SET status = 'delivered',
             leased_until = NULL,
             updated_at = datetime('now')
       WHERE id = ?`,
      [id],
    );
  }

  async markFailed(id: string): Promise<void> {
    await this.execute(
      `UPDATE deliveries
         SET status = 'failed',
             leased_until = NULL,
             updated_at = datetime('now')
       WHERE id = ?`,
      [id],
    );
  }

  /**
   * Put the delivery back into 'pending' with a future next_attempt_at.
   * Caller computes the delay via core/backoff.
   */
  async scheduleRetry(id: string, delayMs: number): Promise<void> {
    await this.execute(
      `UPDATE deliveries
         SET status = 'pending',
             leased_until = NULL,
             next_attempt_at = ?,
             updated_at = datetime('now')
       WHERE id = ?`,
      [isoFromNow(delayMs), id],
    );
  }

  /**
   * Manual retry from the dashboard.
   *
   * Refuses to touch rows that are currently 'in_flight' — a worker is
   * actively holding that delivery and yanking it back to 'pending' would
   * cause the next claim to send the webhook again while the original
   * POST is still mid-flight, producing two near-simultaneous deliveries.
   *
   * Returns:
   *   - { delivery, retried: true }    on success
   *   - { delivery, retried: false }   if row exists but was in_flight (untouched)
   *   - null                            if no such row
   */
  async manualRetry(id: string): Promise<{ delivery: Delivery; retried: boolean } | null> {
    const r = await this.execute(
      `UPDATE deliveries
         SET status = 'pending',
             attempts = 0,
             leased_until = NULL,
             next_attempt_at = datetime('now'),
             updated_at = datetime('now')
       WHERE id = ? AND status != 'in_flight'`,
      [id],
    );
    const current = await this.findById(id);
    if (!current) return null;
    return { delivery: current, retried: r.changes > 0 };
  }

  async listByEvent(eventId: string): Promise<Delivery[]> {
    return this.findMany({ event_id: eventId }, { orderBy: 'created_at', orderDir: 'ASC' });
  }

  async listByStatus(status: DeliveryStatus, limit = 100): Promise<Delivery[]> {
    return this.findMany({ status }, { orderBy: 'next_attempt_at', orderDir: 'ASC', limit });
  }
}

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
}

function isoFromNow(ms: number): string {
  return new Date(Date.now() + ms).toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
}
