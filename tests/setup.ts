// Vitest global setup — env vars must exist before src/config.ts runs.
process.env.ADMIN_KEY = process.env.ADMIN_KEY ?? 'test-admin-key';
process.env.DB_PATH = process.env.DB_PATH ?? './data/test.db';
process.env.PORT = process.env.PORT ?? '0';
process.env.WORKER_SLOTS = process.env.WORKER_SLOTS ?? '2';
process.env.WORKER_POLL_MS = process.env.WORKER_POLL_MS ?? '50';
process.env.DELIVERY_TIMEOUT_MS = process.env.DELIVERY_TIMEOUT_MS ?? '2000';
process.env.LEASE_MS = process.env.LEASE_MS ?? '60000';
process.env.MAX_ATTEMPTS = process.env.MAX_ATTEMPTS ?? '4';
process.env.MAX_RESPONSE_BODY_BYTES = process.env.MAX_RESPONSE_BODY_BYTES ?? '1024';
