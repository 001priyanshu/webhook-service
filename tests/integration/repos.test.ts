import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { Database as Db } from 'better-sqlite3';
import { SubscriptionsRepo } from '../../src/repos/subscriptions.repo';
import { EventsRepo } from '../../src/repos/events.repo';
import { DeliveriesRepo } from '../../src/repos/deliveries.repo';
import { DeliveryAttemptsRepo } from '../../src/repos/delivery-attempts.repo';

function freshDb(): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const schema = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');
  db.exec(schema);
  return db;
}

describe('SubscriptionsRepo', () => {
  let db: Db;
  let repo: SubscriptionsRepo;

  beforeEach(() => {
    db = freshDb();
    repo = new SubscriptionsRepo(db);
  });

  it('create + read round-trips event_types and active flag', async () => {
    const created = await repo.create({
      target_url: 'https://example.com/hook',
      secret: 'secret-1234',
      event_types: ['order.*', 'user.created'],
      active: true,
    });
    expect(created.id).toBeDefined();
    expect(created.event_types).toEqual(['order.*', 'user.created']);
    expect(created.active).toBe(true);
    expect(created.secret).toBe('secret-1234');

    const fetched = await repo.getOne(created.id);
    expect(fetched).toEqual(created);
  });

  it('list returns all', async () => {
    await repo.create({ target_url: 'https://a', event_types: ['x'] });
    await repo.create({ target_url: 'https://b', event_types: ['y'] });
    const all = await repo.list();
    expect(all).toHaveLength(2);
  });

  it('listActive only returns active subs', async () => {
    await repo.create({ target_url: 'https://a', event_types: ['x'], active: true });
    await repo.create({ target_url: 'https://b', event_types: ['y'], active: false });
    const actives = await repo.listActive();
    expect(actives).toHaveLength(1);
    expect(actives[0].target_url).toBe('https://a');
  });

  it('modify patches fields', async () => {
    const s = await repo.create({ target_url: 'https://x', event_types: ['a'] });
    const updated = await repo.modify(s.id, { active: false, event_types: ['b', 'c'] });
    expect(updated?.active).toBe(false);
    expect(updated?.event_types).toEqual(['b', 'c']);
    expect(updated?.target_url).toBe('https://x'); // unchanged
  });

  it('remove returns true on success, false on missing', async () => {
    const s = await repo.create({ target_url: 'https://x', event_types: ['a'] });
    expect(await repo.remove(s.id)).toBe(true);
    expect(await repo.remove(s.id)).toBe(false);
  });
});

describe('EventsRepo idempotency', () => {
  let db: Db;
  let repo: EventsRepo;

  beforeEach(() => {
    db = freshDb();
    repo = new EventsRepo(db);
  });

  it('inserts events without idempotency key freely (no dedup)', async () => {
    await repo.create({ id: 'evt_1', type: 'a', payload: {}, idempotency_key: null });
    await repo.create({ id: 'evt_2', type: 'a', payload: {}, idempotency_key: null });
    const list = await repo.listRecent(10);
    expect(list).toHaveLength(2);
  });

  it('second insert with same idempotency_key throws on UNIQUE violation', async () => {
    await repo.create({ id: 'evt_1', type: 'a', payload: {}, idempotency_key: 'k1' });
    await expect(
      repo.create({ id: 'evt_2', type: 'a', payload: {}, idempotency_key: 'k1' }),
    ).rejects.toThrow();
  });

  it('findByIdempotencyKey retrieves the original', async () => {
    await repo.create({ id: 'evt_1', type: 'a', payload: { x: 1 }, idempotency_key: 'k1' });
    const found = await repo.findByIdempotencyKey('k1');
    expect(found?.id).toBe('evt_1');
    expect(found?.payload).toEqual({ x: 1 });
  });

  it('parses payload back to object', async () => {
    await repo.create({
      id: 'evt_1',
      type: 'a',
      payload: { nested: { value: 42 } },
      idempotency_key: null,
    });
    const e = await repo.getOne('evt_1');
    expect(e?.payload).toEqual({ nested: { value: 42 } });
  });
});

describe('DeliveriesRepo claim + lease', () => {
  let db: Db;
  let events: EventsRepo;
  let subs: SubscriptionsRepo;
  let deliveries: DeliveriesRepo;

  beforeEach(async () => {
    db = freshDb();
    events = new EventsRepo(db);
    subs = new SubscriptionsRepo(db);
    deliveries = new DeliveriesRepo(db);

    // Seed: 1 sub + 1 event + 1 pending delivery
    await subs.create({ target_url: 'https://x', event_types: ['*'], active: true });
    await events.create({ id: 'evt_1', type: 'a', payload: {}, idempotency_key: null });
    await deliveries.create({ id: 'del_1', event_id: 'evt_1', subscription_id: 1, max_attempts: 4 });
  });

  it('claimOne returns the pending delivery and marks it in_flight', async () => {
    const claimed = await deliveries.claimOne(60_000);
    expect(claimed).not.toBeNull();
    expect(claimed!.id).toBe('del_1');
    expect(claimed!.status).toBe('in_flight');
    expect(claimed!.attempts).toBe(1);
    expect(claimed!.leased_until).not.toBeNull();
  });

  it('claimOne returns null when nothing pending', async () => {
    await deliveries.claimOne(60_000);
    const second = await deliveries.claimOne(60_000);
    expect(second).toBeNull();
  });

  it('only one of two concurrent claims wins the same row', async () => {
    const [a, b] = await Promise.all([deliveries.claimOne(60_000), deliveries.claimOne(60_000)]);
    const claimed = [a, b].filter((x) => x !== null);
    expect(claimed).toHaveLength(1);
  });

  it('resetStaleLeases reclaims expired in_flight rows', async () => {
    // Manually plant an in_flight row whose lease is in the past
    db.prepare(`UPDATE deliveries SET status='in_flight', leased_until=datetime('now', '-1 hour') WHERE id='del_1'`).run();

    const reclaimed = await deliveries.resetStaleLeases();
    expect(reclaimed).toBe(1);

    const d = await deliveries.findById('del_1');
    expect(d?.status).toBe('pending');
    expect(d?.leased_until).toBeNull();
  });

  it('scheduleRetry pushes next_attempt_at into the future and returns to pending', async () => {
    await deliveries.claimOne(60_000); // marks in_flight
    await deliveries.scheduleRetry('del_1', 30_000);
    const d = await deliveries.findById('del_1');
    expect(d?.status).toBe('pending');
    expect(new Date(d!.next_attempt_at.replace(' ', 'T') + 'Z').getTime()).toBeGreaterThan(Date.now());
  });

  it('markDelivered and markFailed terminate the row', async () => {
    await deliveries.create({ id: 'del_2', event_id: 'evt_1', subscription_id: 1, max_attempts: 4 });
    await deliveries.markDelivered('del_1');
    await deliveries.markFailed('del_2');
    expect((await deliveries.findById('del_1'))?.status).toBe('delivered');
    expect((await deliveries.findById('del_2'))?.status).toBe('failed');
  });

  it('manualRetry resets attempts to 0 and re-queues', async () => {
    await deliveries.claimOne(60_000); // attempts=1
    await deliveries.markFailed('del_1');
    const result = await deliveries.manualRetry('del_1');
    expect(result?.retried).toBe(true);
    expect(result?.delivery.status).toBe('pending');
    expect(result?.delivery.attempts).toBe(0);
  });

  it('manualRetry refuses to touch in_flight rows', async () => {
    await deliveries.claimOne(60_000); // status=in_flight
    const result = await deliveries.manualRetry('del_1');
    expect(result?.retried).toBe(false);
    expect(result?.delivery.status).toBe('in_flight'); // unchanged
    expect(result?.delivery.attempts).toBe(1);          // unchanged
  });
});

describe('DeliveryAttemptsRepo', () => {
  let db: Db;
  let attempts: DeliveryAttemptsRepo;
  let deliveries: DeliveriesRepo;

  beforeEach(async () => {
    db = freshDb();
    deliveries = new DeliveriesRepo(db);
    attempts = new DeliveryAttemptsRepo(db);
    const subs = new SubscriptionsRepo(db);
    const events = new EventsRepo(db);
    await subs.create({ target_url: 'https://x', event_types: ['*'] });
    await events.create({ id: 'evt_1', type: 'a', payload: {}, idempotency_key: null });
    await deliveries.create({ id: 'del_1', event_id: 'evt_1', subscription_id: 1, max_attempts: 4 });
  });

  it('record + listByDelivery round-trips', async () => {
    await attempts.record('del_1', 1, {
      http_status: 500, response_body: 'oops', error: null, duration_ms: 12,
    });
    await attempts.record('del_1', 2, {
      http_status: 200, response_body: 'ok', error: null, duration_ms: 5,
    });
    const log = await attempts.listByDelivery('del_1');
    expect(log).toHaveLength(2);
    // listByDelivery returns DESC by attempted_at — but inserted in same tick, order may vary;
    // check that both attempts are present.
    expect(log.map((a) => a.attempt_no).sort()).toEqual([1, 2]);
  });
});
