import type { Delivery } from '../types/delivery';
import type { DeliveriesRepo } from '../repos/deliveries.repo';

/**
 * DeliverySelector — the seam for future rate limiting.
 *
 * `FifoSelector` claims the next pending delivery FIFO-style (no per-sub limit).
 * To add per-subscription rate limiting later, write a new implementation
 * (e.g. `RateLimitedSelector`) that respects token buckets per subscription_id,
 * and inject it in server.ts. The worker pool doesn't know or care.
 */
export interface DeliverySelector {
  claimNext(): Promise<Delivery | null>;
}

export class FifoSelector implements DeliverySelector {
  constructor(
    private readonly deliveries: DeliveriesRepo,
    private readonly leaseMs: number,
  ) {}

  claimNext(): Promise<Delivery | null> {
    return this.deliveries.claimOne(this.leaseMs);
  }
}
