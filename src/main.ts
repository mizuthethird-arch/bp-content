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
import { createInstagram } from './adapters/instagram.js';
import { createS3Storage } from './adapters/s3.js';
import { createSharpResizer } from './adapters/sharp.js';
import { createAnnouncementsService } from './application/announcements.service.js';
import { createEventsService } from './application/events.service.js';
import { createMediaService } from './application/media.service.js';
import { createPagesService } from './application/pages.service.js';
import { createSocialPostsService } from './application/social-posts.service.js';
import { loadContentConfig } from './config.js';
import { createFlags } from './infrastructure/flags.js';

const config = loadContentConfig();
const logger = createLogger(config.LOG_LEVEL);
const pool = createPool(config);
const broker = createBroker(config.RABBITMQ_URL);
const valkey = new Redis(config.VALKEY_URL, { maxRetriesPerRequest: 1 });
valkey.on('error', (error) => logger.error({ err: error }, 'valkey failed'));
const relay = createRelay({ pool, broker, onError: (error) => logger.error({ err: error }, 'outbox relay failed') });
relay.start();

const auth = createAuth({
  jwksUrl: config.JWKS_URL,
  issuer: config.JWT_ISSUER,
  staffCookie: config.STAFF_COOKIE,
  denylist: createSessionDenylist(valkey),
  identityUrl: config.IDENTITY_URL,
  clientId: 'content',
  clientSecret: config.SERVICE_CLIENT_SECRET,
});
const events = createEventsService({ pool });
const media = createMediaService({
  pool,
  resizer: createSharpResizer(),
  storage: createS3Storage({
    endpoint: config.S3_ENDPOINT,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  }),
});
const socialPosts = createSocialPostsService({
  pool,
  network: createInstagram({ url: config.INSTAGRAM_URL, token: config.INSTAGRAM_TOKEN }),
  isEnabled: createFlags({ opsUrl: config.OPS_URL, getServiceToken: auth.getServiceToken }),
  publicUrl: config.PUBLIC_URL,
});
const cleaner = setInterval(() => {
  media.removeUnconfirmed().catch((error: unknown) => logger.error({ err: error }, 'removing old uploads failed'));
}, 3_600_000);
const publisher = setInterval(() => {
  events.publishDue().catch((error: unknown) => logger.error({ err: error }, 'publishing scheduled events failed'));
  socialPosts.publishDue().catch((error: unknown) => logger.error({ err: error }, 'publishing on Instagram failed'));
}, 30_000);

const app = buildApp({
  serviceName: config.SERVICE_NAME,
  pool,
  logger,
  broker,
  events,
  pages: createPagesService({ pool }),
  announcements: createAnnouncementsService({ pool }),
  media,
  socialPosts,
  venueId: config.VENUE_ID,
  publicUrl: config.PUBLIC_URL,
  auth,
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
    { stop: async () => clearInterval(cleaner) },
    relay,
    { stop: () => broker.close() },
    { stop: async () => valkey.disconnect() },
  ],
});
