import { Router, type Request, type Response } from 'express';
import { validateBody } from '../../middleware/validate';
import { requireAdminKey } from '../../middleware/admin-auth';
import { createSubscriptionSchema, updateSubscriptionSchema } from '../../schemas/subscription.schema';
import type { SubscriptionsRepo } from '../../repos/subscriptions.repo';

export function subscriptionsRouter(repo: SubscriptionsRepo): Router {
  const router = Router();
  router.use(requireAdminKey);

  router.get('/', async (_req: Request, res: Response) => {
    const subs = await repo.list();
    res.json(subs);
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const sub = await repo.getOne(id);
    if (!sub) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json(sub);
  });

  router.post('/', validateBody(createSubscriptionSchema), async (req: Request, res: Response) => {
    const sub = await repo.create(req.body);
    res.status(201).json(sub);
  });

  router.patch('/:id', validateBody(updateSubscriptionSchema), async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const sub = await repo.modify(id, req.body);
    if (!sub) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json(sub);
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const ok = await repo.remove(id);
    if (!ok) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.status(204).send();
  });

  return router;
}
