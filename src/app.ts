import express, { type Application } from 'express';
import path from 'node:path';
import { errorHandler } from './middleware/error-handler';
import { subscriptionsRouter } from './routes/api/subscriptions.routes';
import { eventsRouter } from './routes/api/events.routes';
import { deliveriesRouter } from './routes/api/deliveries.routes';
import { testReceiverRouter } from './routes/test-receiver.routes';
import { dashboardSubscriptionsRouter } from './routes/dashboard/subscriptions.routes';
import { dashboardEventsRouter, dashboardDeliveriesRouter } from './routes/dashboard/events.routes';
import { config } from './config';
import type { SubscriptionsRepo } from './repos/subscriptions.repo';
import type { EventsRepo } from './repos/events.repo';
import type { DeliveriesRepo } from './repos/deliveries.repo';
import type { DeliveryAttemptsRepo } from './repos/delivery-attempts.repo';

export interface Repos {
  subs: SubscriptionsRepo;
  events: EventsRepo;
  deliveries: DeliveriesRepo;
  attempts: DeliveryAttemptsRepo;
}

export function createApp(repos: Repos): Application {
  const app = express();

  // EJS for dashboard pages
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  // Body parsing
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: true }));

  // Static (for dashboard CSS if/when we add it)
  app.use('/public', express.static(path.join(__dirname, '..', 'public')));

  // Health (no auth)
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // API routes
  app.use('/api/subscriptions', subscriptionsRouter(repos.subs));
  app.use('/api/events', eventsRouter({
    events: repos.events,
    subs: repos.subs,
    deliveries: repos.deliveries,
    attempts: repos.attempts,
  }));
  app.use('/api/deliveries', deliveriesRouter(repos.deliveries, repos.attempts));

  // Test receiver — no auth, useful for end-to-end demos
  app.use('/test/receiver', testReceiverRouter());

  // Dashboard (HTML)
  app.use('/dashboard/subscriptions', dashboardSubscriptionsRouter(repos.subs));
  app.use('/dashboard/events', dashboardEventsRouter(repos.events, repos.deliveries, repos.attempts));
  app.use('/dashboard/deliveries', dashboardDeliveriesRouter(repos.deliveries));

  // Home → redirect into dashboard
  app.get('/', (_req, res) => {
    res.redirect(`/dashboard/subscriptions?admin_key=${encodeURIComponent(config.ADMIN_KEY)}`);
  });

  // Error handler (LAST)
  app.use(errorHandler);

  return app;
}
