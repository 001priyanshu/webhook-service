import { Router, type Request, type Response } from 'express';
import { requireAdminKey } from '../../middleware/admin-auth';
import { config } from '../../config';
import type { EventsRepo } from '../../repos/events.repo';
import type { DeliveriesRepo } from '../../repos/deliveries.repo';
import type { DeliveryAttemptsRepo } from '../../repos/delivery-attempts.repo';

export function dashboardEventsRouter(
  events: EventsRepo,
  deliveries: DeliveriesRepo,
  attempts: DeliveryAttemptsRepo,
): Router {
  const router = Router();
  router.use(requireAdminKey);

  router.get('/', async (_req: Request, res: Response) => {
    const list = await events.listRecent(50);
    const statsByEvent = await events.getDeliveryStatsBatch(list.map((e) => e.id));
    const withStats = list.map((e) => ({
      ...e,
      delivery_stats: statsByEvent.get(e.id)!,
    }));
    res.render('events/list', {
      events: withStats,
      adminKey: config.ADMIN_KEY,
      flash: null,
    });
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const event = await events.getOne(id);
    if (!event) {
      res.status(404).send('Event not found');
      return;
    }
    const dels = await deliveries.listByEvent(id);
    const withAttempts = await Promise.all(
      dels.map(async (d) => ({
        ...d,
        attempts_log: await attempts.listByDelivery(d.id),
      })),
    );
    res.render('events/detail', {
      event,
      deliveries: withAttempts,
      adminKey: config.ADMIN_KEY,
      flash: null,
    });
  });

  return router;
}

export function dashboardDeliveriesRouter(deliveries: DeliveriesRepo): Router {
  const router = Router();
  router.use(requireAdminKey);

  router.post('/:id/retry', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const result = await deliveries.manualRetry(id);
    if (!result) {
      res.status(404).send('Delivery not found');
      return;
    }
    // Bounce back to the event detail. If retry was refused because the row
    // is in_flight, the operator just sees the unchanged state on refresh —
    // that's a reasonable signal in context. A real product would flash a
    // toast like "in flight, try again later".
    res.redirect(`/dashboard/events/${result.delivery.event_id}?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
  });

  return router;
}
