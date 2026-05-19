import { logger } from '../logger';
import type { DeliverySelector } from './selector';
import type { DeliveryProcessor } from './processor';

export interface PoolHandle {
  shutdown(timeoutMs?: number): Promise<void>;
}

/**
 * Spawns N independent worker "slots". Each slot loops:
 *   claim → process → repeat
 * If no work is available it sleeps `pollMs` then tries again.
 *
 * Slots run concurrently in the same Node process. The atomic UPDATE…RETURNING
 * claim (see DeliveriesRepo.claimOne) guarantees two slots never grab the
 * same row.
 */
export function startWorkerPool(
  selector: DeliverySelector,
  processor: DeliveryProcessor,
  slots: number,
  pollMs: number,
): PoolHandle {
  let running = true;
  const inFlight = new Set<Promise<void>>();

  async function slot(slotId: number): Promise<void> {
    logger.info('Worker slot started', { slot: slotId });
    while (running) {
      let delivery;
      try {
        delivery = await selector.claimNext();
      } catch (err) {
        logger.error('Selector claim threw', { slot: slotId, error: (err as Error).message });
        await sleep(pollMs);
        continue;
      }

      if (!delivery) {
        await sleep(pollMs);
        continue;
      }

      const work = (async () => {
        try {
          await processor.process(delivery);
        } catch (err) {
          // Processor swallows its own errors and marks failure, but be safe.
          logger.error('Processor threw unexpectedly', {
            slot: slotId,
            delivery_id: delivery.id,
            error: (err as Error).message,
          });
        }
      })();
      inFlight.add(work);
      await work;
      inFlight.delete(work);
    }
    logger.info('Worker slot stopped', { slot: slotId });
  }

  const slotPromises = Array.from({ length: slots }, (_, i) => slot(i + 1));

  return {
    async shutdown(timeoutMs = 15_000) {
      logger.info('Worker pool shutdown initiated');
      running = false;
      const deadline = Date.now() + timeoutMs;
      while (inFlight.size > 0 && Date.now() < deadline) {
        await sleep(50);
      }
      await Promise.allSettled(slotPromises);
      logger.info('Worker pool shutdown complete');
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
