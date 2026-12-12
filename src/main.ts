import {
  createAuth,
  createBroker,
  createLogger,
  createPool,
  createRelay,
  createSessionDenylist,
  listenForShutdown,
} from '@barpraza/service-kit';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { createAnnouncementsService } from './application/announcements.service.js';
import { createEventsService } from './application/events.service.js';
import { createPagesService } from './application/pages.service.js';
import { loadContentConfig } from './config.js';

const config = loadContentConfig();
const logger = createLogger(config.LOG_LEVEL);
const pool = createPool(config);
const broker = createBroker(config.RABBITMQ_URL);
const valkey = new Redis(config.VALKEY_URL, { maxRetriesPerRequest: 1 });
valkey.on('error', (error) => logger.error({ err: error }, 'valkey failed'));
const relay = createRelay({ pool, broker, onError: (error) => logger.error({ err: error }, 'outbox relay failed') });
relay.start();

const events = createEventsService({ pool });
const publisher = setInterval(() => {
  events.publishDue().catch((error: unknown) => logger.error({ err: error }, 'publishing scheduled events failed'));
}, 30_000);

const app = buildApp({
  serviceName: config.SERVICE_NAME,
  pool,
  logger,
  broker,
  events,
  pages: createPagesService({ pool }),
  announcements: createAnnouncementsService({ pool }),
  venueId: config.VENUE_ID,
  publicUrl: config.PUBLIC_URL,
  auth: createAuth({
    jwksUrl: config.JWKS_URL,
    issuer: config.JWT_ISSUER,
    staffCookie: config.STAFF_COOKIE,
    denylist: createSessionDenylist(valkey),
  }),
  staffCookie: config.STAFF_COOKIE,
  csrfCookie: config.CSRF_COOKIE,
  csrfAllowedOrigins: config.CSRF_ALLOWED_ORIGINS,
});
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, 'listening');
});
listenForShutdown({
  server,
  pool,
  logger,
  consumers: [
    { stop: async () => clearInterval(publisher) },
    relay,
    { stop: () => broker.close() },
    { stop: async () => valkey.disconnect() },
  ],
});
