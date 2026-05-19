/**
 * Seed script for quick demos.
 *
 * Creates two subscriptions pointing at the built-in test receiver
 * (one to /test/receiver which 200s, one to /test/receiver/fail which 5xx's
 * so you can watch retries happen), then ingests a couple of events.
 *
 * Usage:  npm run seed
 */
import 'dotenv/config';
import { config } from '../src/config';

const BASE = `http://127.0.0.1:${config.PORT}`;
const ADMIN = { 'X-Admin-Key': config.ADMIN_KEY, 'Content-Type': 'application/json' };

async function call(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...ADMIN, ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: parsed };
}

async function main() {
  console.log(`Seeding against ${BASE} ...`);

  // Ping to make sure server is up
  const health = await call('GET', '/healthz');
  if (health.status !== 200) {
    console.error('Server not reachable. Start it first with: npm run dev');
    process.exit(1);
  }

  // Subscription 1: success path
  const s1 = await call('POST', '/api/subscriptions', {
    target_url: `${BASE}/test/receiver`,
    secret: 'seed-secret-success-12345',
    event_types: ['order.*', 'user.created'],
    active: true,
  });
  console.log(`  ✓ sub #${(s1.body as { id: number }).id} → /test/receiver (success)`);

  // Subscription 2: retry path
  const s2 = await call('POST', '/api/subscriptions', {
    target_url: `${BASE}/test/receiver/fail`,
    secret: 'seed-secret-retry-67890',
    event_types: ['*'],
    active: true,
  });
  console.log(`  ✓ sub #${(s2.body as { id: number }).id} → /test/receiver/fail (will 500, watch retries)`);

  // Two events
  const e1 = await call('POST', '/api/events', {
    type: 'order.created',
    payload: { order_id: 'ord_seed_1', amount: 4200 },
  }, { 'X-Admin-Key': '' });
  console.log(`  ✓ event ${(e1.body as { id: string }).id} (order.created)`);

  const e2 = await call('POST', '/api/events', {
    type: 'user.created',
    payload: { user_id: 'usr_seed_1' },
  }, { 'X-Admin-Key': '' });
  console.log(`  ✓ event ${(e2.body as { id: string }).id} (user.created)`);

  console.log(`\nDone. Open the dashboard: ${BASE}/?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
