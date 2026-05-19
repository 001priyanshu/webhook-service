import 'dotenv/config';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.length === 0) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

function intEnv(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined) return fallback;
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`Env ${name} must be an integer, got: ${v}`);
  return n;
}

export const config = {
  PORT: intEnv('PORT', 3000),
  ADMIN_KEY: requireEnv('ADMIN_KEY'),
  DB_PATH: process.env.DB_PATH ?? './data/webhook.db',

  WORKER_SLOTS: intEnv('WORKER_SLOTS', 5),
  WORKER_POLL_MS: intEnv('WORKER_POLL_MS', 1000),
  DELIVERY_TIMEOUT_MS: intEnv('DELIVERY_TIMEOUT_MS', 10_000),
  LEASE_MS: intEnv('LEASE_MS', 5 * 60_000),

  MAX_ATTEMPTS: intEnv('MAX_ATTEMPTS', 4),
  MAX_RESPONSE_BODY_BYTES: intEnv('MAX_RESPONSE_BODY_BYTES', 1024),
} as const;

export type Config = typeof config;
