-- Subscriptions: who wants notifications, and for which event types.
CREATE TABLE IF NOT EXISTS subscriptions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  target_url   TEXT    NOT NULL,
  secret       TEXT,
  event_types  TEXT    NOT NULL,                              -- JSON array string
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_active
  ON subscriptions(active);


-- Events: durable record of every ingested event.
CREATE TABLE IF NOT EXISTS events (
  id              TEXT PRIMARY KEY,                           -- 'evt_' + uuid
  type            TEXT NOT NULL,                              -- 'order.created'
  payload         TEXT NOT NULL,                              -- JSON string
  idempotency_key TEXT,                                       -- nullable
  received_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_received_at
  ON events(received_at DESC);

-- Partial unique index: dedupe only when idempotency_key is provided.
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_idempotency_key
  ON events(idempotency_key)
  WHERE idempotency_key IS NOT NULL;


-- Deliveries: one per (event x matching subscription). Each row is a job.
CREATE TABLE IF NOT EXISTS deliveries (
  id               TEXT    PRIMARY KEY,                       -- 'del_' + uuid
  event_id         TEXT    NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  subscription_id  INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  status           TEXT    NOT NULL,                          -- pending|in_flight|delivered|failed
  attempts         INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL DEFAULT 4,
  next_attempt_at  TEXT    NOT NULL,
  leased_until     TEXT,                                      -- for crash recovery
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- The hot index: worker pickup query.
CREATE INDEX IF NOT EXISTS idx_deliveries_pickup
  ON deliveries(status, next_attempt_at);

CREATE INDEX IF NOT EXISTS idx_deliveries_event
  ON deliveries(event_id);

CREATE INDEX IF NOT EXISTS idx_deliveries_subscription
  ON deliveries(subscription_id);


-- Delivery attempts: one row per HTTP call we made to the subscriber.
CREATE TABLE IF NOT EXISTS delivery_attempts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id   TEXT    NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  attempt_no    INTEGER NOT NULL,
  http_status   INTEGER,                                      -- NULL on network error
  response_body TEXT,                                         -- truncated to MAX_RESPONSE_BODY_BYTES
  error         TEXT,                                         -- non-null on network/timeout
  duration_ms   INTEGER NOT NULL,
  attempted_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_attempts_delivery
  ON delivery_attempts(delivery_id, attempted_at DESC);
