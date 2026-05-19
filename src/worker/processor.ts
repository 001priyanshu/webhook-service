import { config } from '../config';
import { logger } from '../logger';
import { sign } from '../core/signer';
import { classify } from '../core/retry-policy';
import { nextDelayMs } from '../core/backoff';
import type { Delivery } from '../types/delivery';
import type { AttemptResult } from '../types/delivery-attempt';
import type { EventsRepo } from '../repos/events.repo';
import type { SubscriptionsRepo } from '../repos/subscriptions.repo';
import type { DeliveriesRepo } from '../repos/deliveries.repo';
import type { DeliveryAttemptsRepo } from '../repos/delivery-attempts.repo';

/**
 * Process exactly one delivery:
 *   1. Hydrate event + subscription
 *   2. Build signed POST request
 *   3. Send with hard timeout
 *   4. Record the attempt
 *   5. Update delivery status (delivered | retry pending | failed)
 *
 * Note: `attempts` was incremented by claimOne(), so the value on the
 * delivery row we received already reflects this attempt.
 */
export class DeliveryProcessor {
  constructor(
    private readonly events: EventsRepo,
    private readonly subs: SubscriptionsRepo,
    private readonly deliveries: DeliveriesRepo,
    private readonly attempts: DeliveryAttemptsRepo,
  ) {}

  async process(delivery: Delivery): Promise<void> {
    const event = await this.events.getOne(delivery.event_id);
    const sub = await this.subs.getOne(delivery.subscription_id);

    if (!event || !sub) {
      logger.error('Delivery references missing event or subscription', {
        delivery_id: delivery.id,
        event_id: delivery.event_id,
        subscription_id: delivery.subscription_id,
      });
      await this.deliveries.markFailed(delivery.id);
      return;
    }

    if (!sub.active) {
      // Subscription was disabled after delivery was created.
      logger.info('Skipping delivery for inactive subscription', {
        delivery_id: delivery.id,
        subscription_id: sub.id,
      });
      await this.deliveries.markFailed(delivery.id);
      return;
    }

    const rawBody = JSON.stringify({
      id: event.id,
      type: event.type,
      payload: event.payload,
    });
    const tsSec = Math.floor(Date.now() / 1000);
    const signature = sub.secret ? sign(sub.secret, tsSec, rawBody) : null;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'webhook-service/1.0',
      'X-Webhook-Id': event.id,
      'X-Webhook-Timestamp': String(tsSec),
      'X-Webhook-Event-Type': event.type,
      'X-Webhook-Delivery-Id': delivery.id,
      'X-Webhook-Attempt': String(delivery.attempts),
    };
    if (signature) headers['X-Webhook-Signature'] = signature;

    const start = Date.now();
    const result = await this.send(sub.target_url, headers, rawBody);
    result.duration_ms = Date.now() - start;

    await this.attempts.record(delivery.id, delivery.attempts, result);

    const outcome = classify(result.http_status, result.error ? new Error(result.error) : null);

    if (outcome === 'success') {
      await this.deliveries.markDelivered(delivery.id);
      logger.info('Delivery succeeded', {
        delivery_id: delivery.id,
        event_id: event.id,
        attempt: delivery.attempts,
        http_status: result.http_status,
      });
      return;
    }

    if (outcome === 'fail' || delivery.attempts >= delivery.max_attempts) {
      await this.deliveries.markFailed(delivery.id);
      logger.warn('Delivery permanently failed', {
        delivery_id: delivery.id,
        event_id: event.id,
        attempt: delivery.attempts,
        max_attempts: delivery.max_attempts,
        http_status: result.http_status,
        error: result.error,
      });
      return;
    }

    // outcome === 'retry' and we still have attempts left
    const delayMs = nextDelayMs(delivery.attempts);
    await this.deliveries.scheduleRetry(delivery.id, delayMs);
    logger.info('Delivery scheduled for retry', {
      delivery_id: delivery.id,
      event_id: event.id,
      attempt: delivery.attempts,
      next_in_ms: delayMs,
      http_status: result.http_status,
      error: result.error,
    });
  }

  private async send(url: string, headers: Record<string, string>, body: string): Promise<AttemptResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.DELIVERY_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });
      const text = await res.text();
      const truncated = text.length > config.MAX_RESPONSE_BODY_BYTES
        ? text.slice(0, config.MAX_RESPONSE_BODY_BYTES) + `\n…[truncated, original ${text.length} bytes]`
        : text;
      return {
        http_status: res.status,
        response_body: truncated,
        error: null,
        duration_ms: 0, // filled by caller
      };
    } catch (err) {
      const e = err as Error;
      const isAbort = e.name === 'AbortError' || /aborted/i.test(e.message);
      return {
        http_status: null,
        response_body: null,
        error: isAbort ? `timeout after ${config.DELIVERY_TIMEOUT_MS}ms` : e.message,
        duration_ms: 0,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
