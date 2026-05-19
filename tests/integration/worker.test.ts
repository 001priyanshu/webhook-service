import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { Database as Db } from 'better-sqlite3';
import { SubscriptionsRepo } from '../../src/repos/subscriptions.repo';
import { EventsRepo } from '../../src/repos/events.repo';
import { DeliveriesRepo } from '../../src/repos/deliveries.repo';
import { DeliveryAttemptsRepo } from '../../src/repos/delivery-attempts.repo';
import { DeliveryProcessor } from '../../src/worker/processor';

function freshDb(): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const schema = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');
  db.exec(schema);
  return db;
}

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  global.fetch = vi.fn(impl) as unknown as typeof fetch;
}

describe('DeliveryProcessor', () => {
  let db: Db;
  let subs: SubscriptionsRepo;
  let events: EventsRepo;
  let deliveries: DeliveriesRepo;
  let attempts: DeliveryAttemptsRepo;
  let processor: DeliveryProcessor;
  let originalFetch: typeof global.fetch;

  beforeEach(async () => {
    db = freshDb();
    subs = new SubscriptionsRepo(db);
    events = new EventsRepo(db);
    deliveries = new DeliveriesRepo(db);
    attempts = new DeliveryAttemptsRepo(db);
    processor = new DeliveryProcessor(events, subs, deliveries, attempts);

    await subs.create({
      target_url: 'https://target.example.com/hook',
      secret: 'shh-test-secret-1234',
      event_types: ['*'],
      active: true,
    });
    await events.create({
      id: 'evt_test',
      type: 'order.created',
      payload: { order_id: 'ord_1' },
      idempotency_key: null,
    });
    await deliveries.create({
      id: 'del_test',
      event_id: 'evt_test',
      subscription_id: 1,
      max_attempts: 4,
    });

    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('marks delivery delivered on 200 + records attempt with signature header', async () => {
    let capturedHeaders: Record<string, string> | null = null;
    mockFetch(async (_url, init) => {
      capturedHeaders = init?.headers as Record<string, string>;
      return new Response('{"ok":true}', { status: 200 });
    });

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('delivered');

    const log = await attempts.listByDelivery('del_test');
    expect(log).toHaveLength(1);
    expect(log[0].http_status).toBe(200);
    expect(log[0].response_body).toBe('{"ok":true}');

    expect(capturedHeaders).not.toBeNull();
    expect(capturedHeaders!['X-Webhook-Signature']).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    expect(capturedHeaders!['X-Webhook-Id']).toBe('evt_test');
    expect(capturedHeaders!['X-Webhook-Event-Type']).toBe('order.created');
  });

  it('reschedules on 5xx if attempts remain', async () => {
    mockFetch(async () => new Response('boom', { status: 503 }));

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('pending');
    expect(d?.attempts).toBe(1);
    expect(new Date(d!.next_attempt_at.replace(' ', 'T') + 'Z').getTime()).toBeGreaterThan(Date.now());
  });

  it('marks failed immediately on 4xx (not 408/429)', async () => {
    mockFetch(async () => new Response('nope', { status: 422 }));

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('failed');
  });

  it('reschedules on 429', async () => {
    mockFetch(async () => new Response('slow down', { status: 429 }));

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('pending');
  });

  it('marks failed after final attempt even on 5xx', async () => {
    mockFetch(async () => new Response('boom', { status: 500 }));

    // Drive the delivery to attempt = max_attempts
    for (let i = 0; i < 4; i++) {
      // Reset next_attempt_at so claim picks it up each time
      await deliveries['execute'](
        `UPDATE deliveries SET next_attempt_at=datetime('now', '-1 second') WHERE id=?`,
        ['del_test'],
      );
      const claimed = await deliveries.claimOne(60_000);
      if (!claimed) break;
      await processor.process(claimed);
    }

    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('failed');
    expect(d?.attempts).toBe(4);
  });

  it('records network error and reschedules', async () => {
    mockFetch(async () => { throw new Error('ECONNRESET'); });

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const log = await attempts.listByDelivery('del_test');
    expect(log[0].error).toContain('ECONNRESET');
    expect(log[0].http_status).toBeNull();
    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('pending');
  });

  it('truncates large response bodies', async () => {
    const huge = 'x'.repeat(5000);
    mockFetch(async () => new Response(huge, { status: 200 }));

    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);

    const log = await attempts.listByDelivery('del_test');
    expect(log[0].response_body!.length).toBeLessThan(2000); // 1024 + marker, well under 2k
    expect(log[0].response_body).toContain('truncated');
  });

  it('marks failed if subscription is inactive', async () => {
    await subs.modify(1, { active: false });
    const claimed = await deliveries.claimOne(60_000);
    await processor.process(claimed!);
    const d = await deliveries.findById('del_test');
    expect(d?.status).toBe('failed');
  });
});
