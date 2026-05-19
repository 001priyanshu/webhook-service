import { Router, type Request, type Response } from 'express';
import { validateBody } from '../../middleware/validate';
import { requireAdminKey } from '../../middleware/admin-auth';
import { ingestEventSchema } from '../../schemas/event.schema';
import { ingestEvent } from '../../core/ingest';
import type { EventsRepo } from '../../repos/events.repo';
import type { SubscriptionsRepo } from '../../repos/subscriptions.repo';
import type { DeliveriesRepo } from '../../repos/deliveries.repo';
import type { DeliveryAttemptsRepo } from '../../repos/delivery-attempts.repo';

interface EventsRouterDeps {
  events: EventsRepo;
  subs: SubscriptionsRepo;
  deliveries: DeliveriesRepo;
  attempts: DeliveryAttemptsRepo;
}

export function eventsRouter(deps: EventsRouterDeps): Router {
  const router = Router();

  // Ingest: open (no admin key) — webhooks ingest needs to be callable by upstream.
  // In a real system this would have its own publisher-key auth; out of scope here.
  router.post('/', validateBody(ingestEventSchema), async (req: Request, res: Response) => {
    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    const result = await ingestEvent(
      { type: req.body.type, payload: req.body.payload, idempotencyKey },
      { events: deps.events, subs: deps.subs, deliveries: deps.deliveries },
    );
    res.status(result.deduped ? 200 : 202).json({
      id: result.event.id,
      deduped: result.deduped,
      matched_subscriptions: result.matched_subscription_ids.length,
    });
  });

  // List and detail require admin key.
  router.get('/', requireAdminKey, async (_req: Request, res: Response) => {
    const events = await deps.events.listRecent(50);
    const statsByEvent = await deps.events.getDeliveryStatsBatch(events.map((e) => e.id));
    const withStats = events.map((e) => ({
      ...e,
      delivery_stats: statsByEvent.get(e.id)!,
    }));
    res.json(withStats);
  });

  router.get('/:id', requireAdminKey, async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const event = await deps.events.getOne(id);
    if (!event) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const deliveries = await deps.deliveries.listByEvent(id);
    const withAttempts = await Promise.all(
      deliveries.map(async (d) => ({
        ...d,
        attempts_log: await deps.attempts.listByDelivery(d.id),
      })),
    );
    res.json({ event, deliveries: withAttempts });
  });

  return router;
}
