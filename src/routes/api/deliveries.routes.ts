import { Router, type Request, type Response } from 'express';
import { requireAdminKey } from '../../middleware/admin-auth';
import type { DeliveriesRepo } from '../../repos/deliveries.repo';
import type { DeliveryAttemptsRepo } from '../../repos/delivery-attempts.repo';

export function deliveriesRouter(
  deliveries: DeliveriesRepo,
  attempts: DeliveryAttemptsRepo,
): Router {
  const router = Router();
  router.use(requireAdminKey);

  router.get('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const d = await deliveries.findById(id);
    if (!d) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const log = await attempts.listByDelivery(id);
    res.json({ delivery: d, attempts: log });
  });

  router.post('/:id/retry', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const result = await deliveries.manualRetry(id);
    if (!result) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (!result.retried) {
      res.status(409).json({
        error: 'conflict',
        message: 'Delivery is currently in_flight; a worker is processing it. Try again after the lease expires.',
        delivery: result.delivery,
      });
      return;
    }
    res.json(result.delivery);
  });

  return router;
}
