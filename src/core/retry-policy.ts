/**
 * Per the spec hints:
 *   200 OK             → delivered
 *   2xx in general     → delivered
 *   408 (Timeout)      → retry
 *   429 (Rate limited) → retry
 *   5xx                → retry
 *   other 4xx          → permanent fail, do not retry
 *   network / timeout  → retry
 */
type Outcome = 'success' | 'retry' | 'fail';

export function classify(httpStatus: number | null, error: Error | null): Outcome {
  if (error) return 'retry'; // network / timeout / abort — always retryable

  if (httpStatus === null) return 'retry'; // unknown but errored

  if (httpStatus >= 200 && httpStatus < 300) return 'success';

  if (httpStatus === 408 || httpStatus === 429) return 'retry';
  if (httpStatus >= 500) return 'retry';

  // All other 4xx (400, 401, 403, 404, 410, 422, …) → permanent fail.
  return 'fail';
}
