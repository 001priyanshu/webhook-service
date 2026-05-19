import { Router, type Request, type Response } from 'express';
import { logger } from '../logger';

interface ReceivedDelivery {
  received_at: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

const recent: ReceivedDelivery[] = [];
const MAX_REMEMBERED = 50;

/**
 * Test receiver — subscribe to http://localhost:3000/test/receiver to watch
 * deliveries flow end-to-end without standing up a separate fake server.
 *
 * GET  /test/receiver       → recent deliveries (most recent first)
 * POST /test/receiver       → records and returns 200
 * POST /test/receiver/fail  → returns 500 (for testing retries)
 * POST /test/receiver/4xx   → returns 422 (for testing permanent fail)
 * POST /test/receiver/slow  → sleeps 12s then returns 200 (for testing timeouts)
 */
export function testReceiverRouter(): Router {
  const router = Router();

  router.post('/', (req: Request, res: Response) => {
    recent.unshift({
      received_at: new Date().toISOString(),
      headers: req.headers,
      body: req.body,
    });
    if (recent.length > MAX_REMEMBERED) recent.length = MAX_REMEMBERED;
    logger.info('Test receiver got delivery', {
      event_id: req.header('x-webhook-id'),
      type: req.header('x-webhook-event-type'),
    });
    res.status(200).json({ ok: true });
  });

  router.post('/fail', (_req: Request, res: Response) => {
    res.status(500).json({ error: 'simulated 500' });
  });

  router.post('/4xx', (_req: Request, res: Response) => {
    res.status(422).json({ error: 'simulated permanent fail' });
  });

  router.post('/slow', async (_req: Request, res: Response) => {
    await new Promise((r) => setTimeout(r, 12_000));
    res.status(200).json({ ok: true });
  });

  router.get('/', (_req: Request, res: Response) => {
    res.json(recent);
  });

  router.delete('/', (_req: Request, res: Response) => {
    recent.length = 0;
    res.status(204).send();
  });

  return router;
}
