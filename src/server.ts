import { config } from './config';
import { openDb } from './db/connection';
import { migrate } from './db/migrate';
import { logger } from './logger';
import { createApp } from './app';
import { SubscriptionsRepo } from './repos/subscriptions.repo';
import { EventsRepo } from './repos/events.repo';
import { DeliveriesRepo } from './repos/deliveries.repo';
import { DeliveryAttemptsRepo } from './repos/delivery-attempts.repo';
import { FifoSelector } from './worker/selector';
import { DeliveryProcessor } from './worker/processor';
import { startWorkerPool } from './worker/pool';

async function main(): Promise<void> {
  const db = openDb(config.DB_PATH);
  migrate(db);

  const repos = {
    subs: new SubscriptionsRepo(db),
    events: new EventsRepo(db),
    deliveries: new DeliveriesRepo(db),
    attempts: new DeliveryAttemptsRepo(db),
  };

  // Crash recovery: any deliveries left in_flight from a previous crash
  // get reset to pending so the worker picks them up again.
  const reclaimed = await repos.deliveries.resetStaleLeases();
  if (reclaimed > 0) logger.info('Reclaimed stale leases on startup', { count: reclaimed });

  const app = createApp(repos);

  const server = app.listen(config.PORT, () => {
    logger.info('Server listening', { port: config.PORT });
  });

  // Worker pool — selector → processor → N slots.
  const selector  = new FifoSelector(repos.deliveries, config.LEASE_MS);
  const processor = new DeliveryProcessor(repos.events, repos.subs, repos.deliveries, repos.attempts);
  const pool      = startWorkerPool(selector, processor, config.WORKER_SLOTS, config.WORKER_POLL_MS);

  // Periodic sweeper: reclaim any in_flight rows whose lease has expired.
  // Runs every minute in addition to the startup reclamation. Cheap UPDATE;
  // changes=0 in the steady state.
  const sweeper = setInterval(() => {
    repos.deliveries
      .resetStaleLeases()
      .then((n) => { if (n > 0) logger.warn('Sweeper reclaimed stale leases', { count: n }); })
      .catch((err: Error) => logger.error('Sweeper failed', { error: err.message }));
  }, 60_000);
  sweeper.unref();

  const shutdown = async (signal: string) => {
    logger.info('Shutdown signal received', { signal });
    clearInterval(sweeper);
    server.close(async () => {
      await pool.shutdown(15_000);
      try { db.close(); } catch { /* ignore */ }
      logger.info('Server closed cleanly');
      process.exit(0);
    });
    setTimeout(() => {
      logger.warn('Forced exit after 20s');
      process.exit(1);
    }, 20_000).unref();
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT',  () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('Fatal startup error', { error: err.message, stack: err.stack });
  process.exit(1);
});
