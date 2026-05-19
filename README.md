# Webhook Delivery Service

A reliable webhook delivery service in a single Node process: subscriptions, event ingest, fan-out, retries with backoff + jitter, HMAC signing, crash recovery, a dashboard, and the full test suite proving it works.

Built as an engineering take-home. Stack: **Node.js + TypeScript + Express + better-sqlite3 + EJS + Joi + lodash**.

**📹 Demo:** [`demo/walkthrough.mp4`](demo/walkthrough.mp4) — 25-second tour through the dashboard (subscribe → ingest → fan-out → retry → edit). Source frames in [`demo/frames/`](demo/frames/), capture script in [`demo/capture.mjs`](demo/capture.mjs).

---

## Run it

```bash
# 1. install
npm install

# 2. copy env (the admin key is required)
cp .env.example .env

# 3. dev mode (auto-reload via tsx)
npm run dev
# OR production-style: build + run
npm run build
npm start

# 4. (optional) seed sample data — run in another terminal while the server is up
npm run seed
```

Then open: **http://localhost:3000/?admin_key=dev-admin-key** → redirects to the dashboard.

Test suite (55 tests, all green):
```bash
npm test
```

---

## What works

- **Subscriptions** — full CRUD via HTTP API and dashboard UI (create/list/edit/delete/toggle active). Glob filters: `*` alone matches everything; `order.*` matches one dot-free segment after `order.` (i.e. `order.created`, `order.refunded` — but **not** `order.refund.partial`); exact strings work too. Implementation in [src/core/matcher.ts](src/core/matcher.ts).
- **Event ingest** — `POST /api/events` with optional `Idempotency-Key` header. Persists durably, fans out to matching subscriptions, returns 202 (or 200 on dedupe).
- **Fan-out & matcher** — atomic: persist event, find matching active subs, create one `delivery` row per match.
- **Worker pool** — 5 independent async slots. Each atomically claims one pending delivery via a single SQLite `UPDATE … RETURNING`. POSTs with hard 10s timeout. Records every attempt.
- **Retry policy** — exponential backoff with uniform jitter: `min(30·2^(n−1), 3600) + rand(0,30)` seconds — so attempt 1 ≈ 30s, 2 ≈ 60s, 3 ≈ 120s, 4 ≈ 240s. Max 4 attempts. 4xx (except 408/429) = permanent fail. 5xx / network / timeout = retry.
- **HMAC signing** — Stripe-style `t=<unix>,v1=<hex-hmac-sha256>`, signs `"{timestamp}.{raw-body}"`. Subscribers verify and check timestamp tolerance (5 min default) for replay protection.
- **Crash recovery** — every claim marks `leased_until = now + 5min`. On startup, any in-flight rows past their lease are reset to pending; a background sweeper repeats the same check every 60s so long-running processes also recover stuck rows without needing a restart. Tested.
- **Dashboard** — server-rendered EJS pages: list/edit/delete subs, recent events with delivery stats, drill into one event to see every delivery attempt, "Retry now" button on failed deliveries.
- **Test receiver** — built-in `/test/receiver` endpoint logs what arrives; `/test/receiver/fail` returns 500; `/test/receiver/4xx` returns 422; `/test/receiver/slow` sleeps to test timeouts. Lets you watch end-to-end without a separate server.

---

## What's incomplete (deliberate — see DECISIONS.md)

- **No SSRF protection.** A subscription pointed at `http://localhost:5432` will hit that. Real systems block private IP ranges; out of scope here.
- **No per-subscription rate limiting.** The seam exists: `DeliverySelector` interface in `src/worker/selector.ts`. Swap `FifoSelector` for a `RateLimitedSelector` in `server.ts`.
- **No streaming response-body cap.** We `await res.text()` first, then truncate to 1KB. A misbehaving subscriber returning a 10MB body holds a worker slot's memory for the duration of the download. A streaming reader with a byte cap would fix this.
- **No per-subscription circuit breaker.** Backoff + jitter mostly mitigates retry storms; circuit breaker is the next layer for a real system.
- **No event retention / TTL.** Old events live forever in SQLite. Fine for a demo.
- **BaseRepo is not a full query builder.** It gives consistent CRUD; subclasses still hold SQLite-flavored SQL. Migrating to Postgres later would need flavor adjustments in the few raw queries.
- **Hard delete cascades, no soft-delete.** Deleting a subscription or event cascades to its deliveries and attempts (`ON DELETE CASCADE`). A production system would add a `deleted_at` column for audit-trail preservation.

---

## How to drive it (curl)

The admin key is `dev-admin-key` by default.

```bash
# create a subscription pointing at the built-in test receiver
curl -X POST http://localhost:3000/api/subscriptions \
  -H "X-Admin-Key: dev-admin-key" -H "Content-Type: application/json" \
  -d '{"target_url":"http://localhost:3000/test/receiver","secret":"my-shared-secret","event_types":["order.*"]}'

# list subscriptions
curl http://localhost:3000/api/subscriptions -H "X-Admin-Key: dev-admin-key"

# update (e.g. toggle active off)
curl -X PATCH http://localhost:3000/api/subscriptions/1 \
  -H "X-Admin-Key: dev-admin-key" -H "Content-Type: application/json" \
  -d '{"active":false}'

# delete
curl -X DELETE http://localhost:3000/api/subscriptions/1 -H "X-Admin-Key: dev-admin-key"

# ingest an event (no admin key needed on ingest)
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -d '{"type":"order.created","payload":{"order_id":"ord_1","amount":4200}}'

# ingest with idempotency key (re-sending returns the same event, no extra delivery)
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" -H "Idempotency-Key: my-unique-key-1" \
  -d '{"type":"user.created","payload":{"user_id":"usr_1"}}'

# list events with delivery stats
curl http://localhost:3000/api/events -H "X-Admin-Key: dev-admin-key"

# inspect one event in full (deliveries + attempts)
curl http://localhost:3000/api/events/<EVENT_ID> -H "X-Admin-Key: dev-admin-key"

# manually retry a delivery
curl -X POST http://localhost:3000/api/deliveries/<DELIVERY_ID>/retry -H "X-Admin-Key: dev-admin-key"

# inspect what the test receiver got
curl http://localhost:3000/test/receiver
```

---

## Subscriber-side: how to verify our signature

Every webhook we send has `X-Webhook-Signature: t=<unix>,v1=<hex-hmac>`. Verify it in 10 lines:

```typescript
import crypto from 'node:crypto';

function verifyWebhook(secret: string, header: string, rawBody: string, toleranceSec = 300): boolean {
  const parts = Object.fromEntries(
    header.split(',').map((p) => p.trim().split('=') as [string, string]),
  );
  const t = parseInt(parts.t, 10);
  const v1 = parts.v1;
  if (!t || !v1) return false;

  if (Math.abs(Math.floor(Date.now() / 1000) - t) > toleranceSec) return false;

  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
}
```

Important: we sign the **exact bytes we send you** — i.e. our canonical `JSON.stringify({id, type, payload})`. Your verification must compute the HMAC over the **raw HTTP request body bytes** you receive, not over a re-parsed-and-re-stringified version of them. If your framework auto-parses JSON, use a raw-body buffer (Express: `express.raw({type: 'application/json'})`; Fastify: the `rawBody` plugin). `JSON.parse(body) + JSON.stringify(parsed)` can produce different bytes than what arrived (key order, Unicode escape style), and the HMAC will fail.

Note on what's signed: this service wraps the producer's payload in `{id, type, payload}` and canonically re-serializes once on send. The producer's original raw bytes are not preserved — receivers verify against the wrapped envelope, which is the only thing they actually receive.

---

## How a crash is handled (the failure model)

1. Worker slot atomically claims a pending delivery — it sets `status='in_flight'` and `leased_until=now+5min` in one UPDATE.
2. Worker POSTs to the subscriber.
3. If the process **crashes here** (after the POST left, before we wrote the result), the row stays `in_flight` until its lease expires.
4. On next startup, `resetStaleLeases()` flips any `in_flight` rows past their lease back to `pending`. The worker will pick them up again.
5. The subscriber may receive the same event twice. That's **at-least-once** delivery, and it's why every webhook carries `X-Webhook-Id: <event_id>` — subscribers should dedupe by that.

---

## Project layout

```
src/
├── server.ts                 # bootstrap: migrate → reset leases → start Express + worker pool
├── app.ts                    # Express app factory
├── config.ts                 # typed env vars
├── logger.ts                 # JSON console logger
├── db/
│   ├── connection.ts         # better-sqlite3 + WAL + foreign keys
│   ├── migrate.ts            # runs schema.sql on startup
│   └── schema.sql            # all CREATE TABLE
├── types/                    # plain TS interfaces
├── repos/
│   ├── base.repo.ts          # async CRUD primitives (see DECISIONS.md)
│   └── *.repo.ts             # extend BaseRepo, add domain methods
├── core/                     # pure functions (matcher, signer, backoff, retry-policy, ids, ingest)
├── worker/
│   ├── selector.ts           # DeliverySelector seam (FifoSelector now; rate-limit future)
│   ├── processor.ts          # the actual delivery logic
│   └── pool.ts               # N async slots with graceful shutdown
├── routes/
│   ├── api/                  # JSON API
│   ├── dashboard/            # HTML pages (EJS)
│   └── test-receiver.routes.ts
├── middleware/               # admin-auth, validate (Joi), error-handler
├── schemas/                  # Joi schemas
└── views/                    # EJS templates

tests/
├── unit/                     # matcher, signer, backoff, retry-policy
├── integration/              # repos (real SQLite :memory:), worker (fake fetch)
└── e2e/                      # full stack: Express + worker pool + fake HTTP subscriber + crash recovery
```

---

## What I'd improve with more time

- **SSRF guard** on subscription URLs (block private IPs, deny-list ports). Real systems do this.
- **Per-subscription circuit breaker** — open after N consecutive failures, half-open with one trial. Cleaner than relying on backoff alone when a subscriber is hard-down.
- **Per-subscription rate limiting** — the `DeliverySelector` seam is wired; just need an impl.
- **Pagination + filtering** on the dashboard events list — currently `LIMIT 50`.
- **Body archival to disk** if you ever want to keep big response bodies (today they're truncated to 1KB to keep SQLite small).
- **Migrations with versioning** (knex/umzug-style) — current setup uses `IF NOT EXISTS` and a single schema.sql.
- **Structured tracing** instead of just JSON logs — trace ID per ingest threading through to attempts.

---

## Environment variables

| Var | Default | Notes |
|---|---|---|
| `PORT` | 3000 | |
| `ADMIN_KEY` | (required) | Header `X-Admin-Key` or `?admin_key=` query param |
| `DB_PATH` | `./data/webhook.db` | SQLite file location (parent dir auto-created) |
| `WORKER_SLOTS` | 5 | Parallel deliveries in flight |
| `WORKER_POLL_MS` | 1000 | Idle poll interval per slot |
| `DELIVERY_TIMEOUT_MS` | 10000 | Per-HTTP-call timeout |
| `LEASE_MS` | 300000 | How long a claimed delivery stays "owned" |
| `MAX_ATTEMPTS` | 4 | Hard cap before status=failed |
| `MAX_RESPONSE_BODY_BYTES` | 1024 | Stored response body cap |

The HMAC verifier in `src/core/signer.ts` exposes a `toleranceSec` option (default 300s) — it's a function argument, not a global env var, so subscribers embedding the helper choose their own tolerance.
