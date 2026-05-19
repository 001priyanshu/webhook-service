import { Router, type Request, type Response } from 'express';
import { requireAdminKey } from '../../middleware/admin-auth';
import { config } from '../../config';
import type { SubscriptionsRepo } from '../../repos/subscriptions.repo';
import type { SubscriptionInput, SubscriptionUpdate } from '../../types/subscription';

export function dashboardSubscriptionsRouter(repo: SubscriptionsRepo): Router {
  const router = Router();
  router.use(requireAdminKey);

  router.get('/', async (_req: Request, res: Response) => {
    const subscriptions = await repo.list();
    res.render('subscriptions/list', {
      subscriptions,
      adminKey: config.ADMIN_KEY,
      flash: null,
    });
  });

  router.get('/new', (_req: Request, res: Response) => {
    res.render('subscriptions/form', {
      subscription: null,
      adminKey: config.ADMIN_KEY,
      flash: null,
    });
  });

  router.post('/', async (req: Request, res: Response) => {
    const input = parseSubscriptionForm(req.body);
    try {
      await repo.create(input);
      res.redirect(`/dashboard/subscriptions?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
    } catch (err) {
      res.status(400).render('subscriptions/form', {
        subscription: null,
        adminKey: config.ADMIN_KEY,
        flash: { type: 'err', message: (err as Error).message },
      });
    }
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    const subscription = await repo.getOne(id);
    if (!subscription) {
      res.status(404).send('Subscription not found');
      return;
    }
    res.render('subscriptions/form', {
      subscription,
      adminKey: config.ADMIN_KEY,
      flash: null,
    });
  });

  router.post('/:id', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    const patch = parseSubscriptionForm(req.body) as SubscriptionUpdate;
    const updated = await repo.modify(id, patch);
    if (!updated) {
      res.status(404).send('Subscription not found');
      return;
    }
    res.redirect(`/dashboard/subscriptions?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
  });

  router.post('/:id/toggle', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    const current = await repo.getOne(id);
    if (!current) {
      res.status(404).send('Subscription not found');
      return;
    }
    await repo.modify(id, { active: !current.active });
    res.redirect(`/dashboard/subscriptions?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
  });

  router.post('/:id/delete', async (req: Request, res: Response) => {
    const id = parseInt(String(req.params.id), 10);
    await repo.remove(id);
    res.redirect(`/dashboard/subscriptions?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
  });

  return router;
}

function parseSubscriptionForm(body: Record<string, unknown>): SubscriptionInput {
  const eventTypesRaw = String(body.event_types ?? '');
  const eventTypes = eventTypesRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    target_url: String(body.target_url ?? ''),
    secret: body.secret ? String(body.secret) : null,
    event_types: eventTypes,
    active: body.active === '1' || body.active === 'on' || body.active === true,
  };
}
