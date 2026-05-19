/**
 * Exponential backoff + uniform jitter.
 *   attempt=1 → ~30s
 *   attempt=2 → ~60s
 *   attempt=3 → ~120s
 *   attempt=4 → ~240s
 * Capped at 1 hour. Jitter is ±30s uniform.
 *
 * Why jitter: spec hints at retry storms when a subscriber comes back up.
 * Without jitter, every failed delivery from the same outage retries at
 * the exact same future moments, pile-driving the recovering subscriber.
 */
const BASE_SECONDS = 30;
const CAP_SECONDS = 60 * 60;
const JITTER_SECONDS = 30;

export function nextDelayMs(attempt: number): number {
  if (attempt < 1) attempt = 1;
  const expSeconds = BASE_SECONDS * Math.pow(2, attempt - 1);
  const baseSeconds = Math.min(expSeconds, CAP_SECONDS);
  const jitter = Math.floor(Math.random() * JITTER_SECONDS);
  return (baseSeconds + jitter) * 1000;
}
