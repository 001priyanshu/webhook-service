# AI interactions log

Honest record of where AI helped and where I overrode it. Every line I shipped, I understand and can defend.

## 1. Queue substrate: DB or Redis?
Asked whether a single-process webhook service should pull in Redis/BullMQ or use the deliveries table as the queue. AI walked through the tradeoffs — spec wants single-process, restart-safe, the dashboard needs the data in the DB anyway, so Redis would mean mirroring queue state into the DB and running another container for no gain. **Kept**: DB-as-queue. **Rejected**: a follow-up suggestion to add an in-memory hot-cache layer on top — invalidation complexity for no real win at demo scale.

## 2. UUIDv5 vs partial unique index for idempotency
Asked whether to derive the event ID from the idempotency key via UUIDv5 (so `INSERT OR IGNORE` handles dedupe naturally) or keep ID and key as separate columns with a partial unique index. AI argued for the column approach: clearer separation of concerns, single ID-generation path, no magic namespace constant, event IDs stay unguessable. **Kept**: column + partial unique index. I added the "you can't TTL keys independently if they're the ID" point AI initially missed.

## 3. Worker model: batch poll vs independent slot pool
Asked whether the 5 workers should be one loop pulling a batch of 5 and `Promise.all`'ing them, or 5 independent async loops each claiming one row. AI made the case for independent slots — batches are gated by the slowest delivery in the batch, while independent slots keep the fast ones moving. **Kept**: independent slots. **Modified**: AI's sketch used `setInterval` to drive each slot; I switched to `while (running)` because intervals can fire while the previous tick is still awaiting.

## 4. BaseRepo: sync API or async wrap?
I asked for BaseRepo so swapping the DB later only touches one class. AI strongly recommended async signatures (wrapping each better-sqlite3 call in `Promise.resolve`) even though SQLite is synchronous. Otherwise, the day we move to `pg`, every caller breaks. **Kept**: async. **Rejected**: AI's pushy upsell to add Kysely as "future-proofing" — that's a whole separate decision and a real dependency.

## 5. Don't dedupe ingest by `hash(payload)`
Asked whether `(type, hash(payload))` could replace client-supplied idempotency keys. AI shot it down with a concrete counter-example: a customer legitimately buying the same product twice in the same minute produces two identical `order.created` events. The server can't infer "same logical action" from bytes; only the client can declare it. **Kept**: this reasoning verbatim — convinced me.

## 6. Browser smoke caught what 55 tests missed
After the unit/integration/e2e suite was green, AI suggested I drive the dashboard in a real browser before declaring done. Found two real bugs: (a) an EJS escape bug — I'd used `<%= %>` on a ternary expression containing HTML strings, which rendered as literal text in the idempotency-key row; (b) deleting a subscription with deliveries crashed the dev server (`SQLITE_CONSTRAINT_FOREIGNKEY` — no `ON DELETE CASCADE`). **Kept**: both fixes (split EJS into proper `<% if %>`, added cascade to the schema FKs). **Rejected**: a suggestion to add EJS render tests — brittle, low signal; the right answer is discipline on `<%= %>` vs `<%- %>`.

## 7. Adversarial review by a fresh agent — and where I disagreed
I spun up a separate AI agent that had only the spec PDF (no project context, no chat history) and asked it to evaluate the submission. Verdict: "Solid." It flagged 6 things, 5 of which were genuine: `SIGNATURE_TOLERANCE_SEC` was declared in config but never wired anywhere (dead env var), README backoff formula was off-by-one vs the code, no periodic stale-lease sweeper (`resetStaleLeases()` only ran at startup), N+1 query on dashboard event list, and `manualRetry` could yank an `in_flight` row back to `pending` (duplicate-delivery race). **Kept**: all 5 fixes. **Rejected**: its sixth claim that "HMAC is computed over the wrong bytes" — on re-checking the code, sender and receiver both see the same canonical bytes (we sign the wrapped envelope; the producer's raw bytes are not preserved by design). Updated the README to make this unambiguous instead of changing the signing logic.
