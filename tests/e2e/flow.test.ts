import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Database as Db } from 'better-sqlite3';
import { SubscriptionsRepo } from '../../src/repos/subscriptions.repo';
import { EventsRepo } from '../../src/repos/events.repo';
import { DeliveriesRepo } from '../../src/repos/deliveries.repo';
import { DeliveryAttemptsRepo } from '../../src/repos/delivery-attempts.repo';
import { createApp } from '../../src/app';
import { FifoSelector } from '../../src/worker/selector';
import { DeliveryProcessor } from '../../src/worker/processor';
import { startWorkerPool, type PoolHandle } from '../../src/worker/pool';

const ADMIN_KEY = 'test-admin-key';

interface Received {
  headers: http.IncomingHttpHeaders;
  body: string;
}

interface FakeSubscriber {
  port: number;
  received: Received[];
  setResponder(fn: (req: http.IncomingMessage) => { status: number; body?: string }): void;
  close(): Promise<void>;
}

function startFakeSubscriber(): Promise<FakeSubscriber> {
  const received: Received[] = [];
  let responder = (_req: http.IncomingMessage) => ({ status: 200, body: '{"ok":true}' });

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      const resp = responder(req);
      res.statusCode = resp.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(resp.body ?? '{}');
    });
  });

  return new Promise((resolve) => {
    server.listen(0, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        received,
        setResponder: (fn) => { responder = fn; },
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function freshDb(): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const schema = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');
  db.exec(schema);
  return db;
}

async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('end-to-end webhook flow', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let server: http.Server;
  let baseUrl: string;
  let pool: PoolHandle;
  let fakeSub: FakeSubscriber;

  beforeAll(async () => {
    db = freshDb();
    const repos = {
      subs: new SubscriptionsRepo(db),
      events: new EventsRepo(db),
      deliveries: new DeliveriesRepo(db),
      attempts: new DeliveryAttemptsRepo(db),
    };
    app = createApp(repos);
    server = app.listen(0);
    await new Promise<void>((r) => server.on('listening', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;

    const selector = new FifoSelector(repos.deliveries, 60_000);
    const processor = new DeliveryProcessor(repos.events, repos.subs, repos.deliveries, repos.attempts);
    pool = startWorkerPool(selector, processor, 2, 50);

    fakeSub = await startFakeSubscriber();
  });

  afterAll(async () => {
    await pool.shutdown(5000);
    await new Promise<void>((r) => server.close(() => r()));
    await fakeSub.close();
    db.close();
  });

  async function api(method: string, path: string, body?: unknown, headers: Record<string,string> = {}): Promise<{ status: number; body: unknown }> {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': ADMIN_KEY,
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: parsed };
  }

  it('subscribe → ingest → deliver succeeds end-to-end', async () => {
    fakeSub.setResponder(() => ({ status: 200, body: '{"ok":true}' }));

    const sub = await api('POST', '/api/subscriptions', {
      target_url: `http://127.0.0.1:${fakeSub.port}/hook`,
      secret: 'webhook-secret-12345',
      event_types: ['order.*'],
    });
    expect(sub.status).toBe(201);

    const ingest = await api('POST', '/api/events', {
      type: 'order.created',
      payload: { order_id: 'ord_1' },
    }, { 'X-Admin-Key': '' }); // ingest has no admin gate
    expect(ingest.status).toBe(202);
    const ingestBody = ingest.body as { id: string; matched_subscriptions: number };
    expect(ingestBody.matched_subscriptions).toBe(1);

    await waitFor(() => fakeSub.received.length === 1, 3000);

    const got = fakeSub.received[0];
    expect(got.headers['x-webhook-id']).toBe(ingestBody.id);
    expect(got.headers['x-webhook-event-type']).toBe('order.created');
    expect(got.headers['x-webhook-signature']).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    expect(JSON.parse(got.body)).toEqual({
      id: ingestBody.id,
      type: 'order.created',
      payload: { order_id: 'ord_1' },
    });
  });

  it('5xx retries until success', async () => {
    fakeSub.received.length = 0;
    let attempts = 0;
    fakeSub.setResponder(() => {
      attempts += 1;
      if (attempts < 2) return { status: 503, body: 'boom' };
      return { status: 200, body: 'ok' };
    });

    // We need a sub that backs off fast for the test. Override the existing one
    // by creating a fresh one to a different path so the responder logic is clean.
    const sub = await api('POST', '/api/subscriptions', {
      target_url: `http://127.0.0.1:${fakeSub.port}/retry-test`,
      event_types: ['retry.test'],
    });
    expect(sub.status).toBe(201);

    const ingest = await api('POST', '/api/events', {
      type: 'retry.test',
      payload: { x: 1 },
    });
    expect(ingest.status).toBe(202);

    // First attempt happens fast; second attempt schedules ~30s in the future
    // (backoff). For the test we don't want to wait 30s — we manually advance
    // next_attempt_at by reaching into the DB.
    await waitFor(() => fakeSub.received.length >= 1, 3000);

    // Wait until the processor has actually finished scheduling the retry
    // (status back to 'pending', attempts >= 1). Otherwise our UPDATE races
    // against scheduleRetry().
    await waitFor(() => {
      const row = db
        .prepare(`SELECT status, attempts FROM deliveries WHERE event_id = (SELECT id FROM events WHERE type='retry.test' LIMIT 1)`)
        .get() as { status: string; attempts: number } | undefined;
      return !!row && row.status === 'pending' && row.attempts >= 1;
    }, 3000);

    db.prepare(
      `UPDATE deliveries SET next_attempt_at = datetime('now', '-1 second')
       WHERE status='pending'`,
    ).run();

    await waitFor(() => fakeSub.received.length >= 2, 3000);
    expect(fakeSub.received.length).toBeGreaterThanOrEqual(2);
  });

  it('idempotency: same key returns same event id, no extra delivery', async () => {
    fakeSub.received.length = 0;
    fakeSub.setResponder(() => ({ status: 200, body: 'ok' }));

    const sub = await api('POST', '/api/subscriptions', {
      target_url: `http://127.0.0.1:${fakeSub.port}/idem-test`,
      event_types: ['idem.test'],
    });
    expect(sub.status).toBe(201);

    const first = await api('POST', '/api/events',
      { type: 'idem.test', payload: { x: 1 } },
      { 'Idempotency-Key': 'idem-key-1' },
    );
    const second = await api('POST', '/api/events',
      { type: 'idem.test', payload: { x: 999 } },  // different payload, same key
      { 'Idempotency-Key': 'idem-key-1' },
    );

    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    const f = first.body as { id: string; deduped: boolean };
    const s = second.body as { id: string; deduped: boolean };
    expect(s.id).toBe(f.id);
    expect(s.deduped).toBe(true);

    await waitFor(() => fakeSub.received.length === 1, 3000);
    expect(fakeSub.received.length).toBe(1); // dedupe: only ONE delivery
  });
});

describe('crash recovery', () => {
  it('resetStaleLeases reclaims in_flight rows on startup', async () => {
    const db = freshDb();
    const subs = new SubscriptionsRepo(db);
    const events = new EventsRepo(db);
    const deliveries = new DeliveriesRepo(db);

    await subs.create({ target_url: 'https://x', event_types: ['*'], active: true });
    await events.create({ id: 'evt_crash', type: 'a', payload: {}, idempotency_key: null });
    await deliveries.create({ id: 'del_crash', event_id: 'evt_crash', subscription_id: 1, max_attempts: 4 });

    // Simulate crash: a worker was holding this row but never finished
    db.prepare(
      `UPDATE deliveries SET status='in_flight', leased_until=datetime('now', '-1 hour') WHERE id='del_crash'`,
    ).run();

    const reclaimed = await deliveries.resetStaleLeases();
    expect(reclaimed).toBe(1);

    const recovered = await deliveries.findById('del_crash');
    expect(recovered?.status).toBe('pending');
    expect(recovered?.leased_until).toBeNull();

    db.close();
  });
});
