import _ from 'lodash';
import { BaseRepo, type QueryOptions } from './base.repo';
import type { Db } from '../db/connection';
import type {
  Subscription,
  SubscriptionRow,
  SubscriptionInput,
  SubscriptionUpdate,
} from '../types/subscription';

export class SubscriptionsRepo extends BaseRepo<SubscriptionRow> {
  constructor(db: Db) {
    super(db, 'subscriptions', 'id');
  }

  // ───────────── Domain reads ─────────────

  async getOne(id: number): Promise<Subscription | null> {
    const row = await this.findById(id);
    return row ? this.toDomain(row) : null;
  }

  async list(opts?: QueryOptions): Promise<Subscription[]> {
    const rows = await this.findMany({}, { orderBy: 'id', orderDir: 'DESC', ...opts });
    return rows.map((r) => this.toDomain(r));
  }

  async listActive(): Promise<Subscription[]> {
    const rows = await this.findMany({ active: 1 });
    return rows.map((r) => this.toDomain(r));
  }

  // ───────────── Domain writes ─────────────

  async create(input: SubscriptionInput): Promise<Subscription> {
    const row = await this.insert({
      target_url: input.target_url,
      secret: input.secret ?? null,
      event_types: JSON.stringify(input.event_types),
      active: input.active === false ? 0 : 1,
    });
    return this.toDomain(row);
  }

  async modify(id: number, patch: SubscriptionUpdate): Promise<Subscription | null> {
    const rowPatch: Partial<SubscriptionRow> = {};
    if (patch.target_url !== undefined)  rowPatch.target_url  = patch.target_url;
    if (patch.secret !== undefined)      rowPatch.secret      = patch.secret;
    if (patch.event_types !== undefined) rowPatch.event_types = JSON.stringify(patch.event_types);
    if (patch.active !== undefined)      rowPatch.active      = patch.active ? 1 : 0;

    if (_.isEmpty(rowPatch)) return this.getOne(id);

    const row = await this.update(id, rowPatch);
    return row ? this.toDomain(row) : null;
  }

  async remove(id: number): Promise<boolean> {
    return this.delete(id);
  }

  // ───────────── Mapper ─────────────

  private toDomain(row: SubscriptionRow): Subscription {
    let eventTypes: string[];
    try {
      const parsed = JSON.parse(row.event_types);
      eventTypes = Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      eventTypes = [];
    }
    return {
      id: row.id,
      target_url: row.target_url,
      secret: row.secret,
      event_types: eventTypes,
      active: row.active === 1,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }
}
