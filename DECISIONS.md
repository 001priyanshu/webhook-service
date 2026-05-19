# Design decisions

## Storage
SQLite via `better-sqlite3` (WAL, FK enforced). One durable file, fits a single-process service. Considered Postgres (overkill for the demo, adds compose infra) and in-memory `Map` (spec disallows — events must survive restart). Trade-off: SQLite-flavored SQL leaks into the few raw queries (`claimOne`, `resetStaleLeases`); migrating to Postgres later would need flavor adjustments there even though `BaseRepo`'s CRUD primitives are async-shaped already.

## Concurrency / worker model
5 independent async slots in the same process. Each loops `claim → process → repeat`. Considered batch polling (`Promise.all` of N at once — but the batch is gated by the slowest delivery, so fast ones block) and a separate worker process (doubles boilerplate; spec says single process). The atomic `UPDATE … WHERE id = (SELECT … LIMIT 1) RETURNING *` claim guarantees two slots never grab the same row, even under interleaved `await`.

## Retry policy
Exponential backoff with uniform jitter: `min(30·2^(n−1), 3600) + rand(0,30)` seconds — attempt 1 ≈ 30s, 2 ≈ 60s, 3 ≈ 120s, 4 ≈ 240s. Max 4 attempts. 2xx delivered, 5xx + network + 408/429 retry, other 4xx permanent fail. Jitter is the textbook answer to the spec's "avoid retry storms" hint — without it, every failed delivery from one subscriber outage retries at the same future moments and re-hammers the recovering subscriber. Considered fixed delay (wasteful) and decorrelated jitter (smoother but overkill at 4 attempts). Crash recovery is layered on with a 5-min lease + a 60s background sweeper that re-runs `resetStaleLeases()`.

## Payload signing
Stripe-style `X-Webhook-Signature: t=<unix>,v1=<hex-hmac-sha256>` over `"{timestamp}.{raw-body}"`. Putting the timestamp inside the signed string is what blocks replay attacks — the verifier rejects if `|now − t| > tolerance`, and tampering with `t` invalidates the HMAC. Considered plain HMAC over the body (no replay protection) and no signing (subscribers can't verify origin). README has a 10-line copy-paste verify snippet for subscribers in any language.

## Dashboard scope
Server-rendered EJS with form POSTs. Five pages: subscriptions list/edit, events list, event detail (with "Retry now" button on each delivery card). Considered a React SPA (~1.5h of Vite/proxy/CORS setup the spec explicitly says isn't graded) and JSON-only (would make the live walkthrough awkward — reviewer would have to curl every action). Admin auth is a single shared key passed via header or query string; documented as demo-grade.

---

## Other calls I'd defend in the walkthrough

- **Event-type matching**: single-segment glob — `*` alone matches everything, `*` inside a pattern matches one dot-free segment (`order.*` matches `order.created` and `order.refunded` but not `order.refund.partial`). Rejected full regex (DoS surface, brittle for users to write), multi-segment `**` globs (overkill — the spec example only shows `user.*`), and exact-match-only (too restrictive — the spec explicitly uses `user.*` as an example). Matches the convention every webhook product (Stripe, SNS, RabbitMQ topic exchanges) uses, so subscribers' mental model is already familiar.
- **Idempotency**: nullable column + partial UNIQUE index on `events.idempotency_key`. Rejected UUIDv5-from-key (couples system ID with client retry token; needs two ID-generation paths; makes IDs guessable) and a separate `idempotency_keys` table (overkill).
- **BaseRepo**: async-shaped CRUD even though SQLite is sync. The promise wrap is one microtask of overhead; the alternative is breaking every caller the day we move to `pg`.
- **Delete cascade**: `ON DELETE CASCADE` on `deliveries.subscription_id`, `deliveries.event_id`, `delivery_attempts.delivery_id`. Wipes audit history; production should soft-delete with `deleted_at`. Demo UX needed Delete to "just work."
- **Manual retry**: refuses to touch `in_flight` rows (returns 409 from the JSON API). Otherwise resets `attempts=0` and re-queues. Prevents duplicate-delivery race when an operator clicks Retry while a worker is mid-POST.
- **Response body cap**: stored response bodies truncated to 1KB with a marker. Prevents a misbehaving subscriber from ballooning SQLite.
- **Rate-limit seam**: `DeliverySelector` interface in `src/worker/selector.ts`. Currently only `FifoSelector`; adding a `RateLimitedSelector` is a one-class change, no other code touched.
