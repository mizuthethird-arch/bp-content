import { createService, pingBroker, pingDb, type Broker, type DbPool } from '@barpraza/service-kit';
import type { Express } from 'express';
import type { Logger } from 'pino';
import type { AnnouncementsService } from './application/announcements.service.js';
import type { EventsService } from './application/events.service.js';
import type { MediaService } from './application/media.service.js';
import type { PagesService } from './application/pages.service.js';
import type { SocialPostsService } from './application/social-posts.service.js';
import { registerAnnouncementRoutes } from './http/announcements.js';
import { registerEventDraftRoutes } from './http/event-drafts.js';
import { registerEventRoutes } from './http/events.js';
import { createGuards, type GuardDeps } from './http/guards.js';
import { registerMediaRoutes } from './http/media.js';
import { registerPageRoutes } from './http/pages.js';
import { registerSocialPostRoutes } from './http/social-posts.js';

export interface AppDeps extends GuardDeps {
  serviceName: string;
  pool: DbPool;
  logger: Logger;
  broker: Broker;
  events: EventsService;
  pages: PagesService;
  announcements: AnnouncementsService;
  media: MediaService;
  socialPosts: SocialPostsService;
  /** The venue the public routes answer for. */
  venueId: string;
  /** Base URL of the public site. */
  publicUrl: string;
}

/** Builds bp-content: the health routes of service-kit (/readyz checks MySQL and RabbitMQ), the agenda, the pages, the announcements, the image uploads and the Instagram posts. */
export function buildApp(deps: AppDeps): Express {
  return createService({
    serviceName: deps.serviceName,
    logger: deps.logger,
    ping: () => pingDb(deps.pool),
    pingBroker: () => pingBroker(deps.broker),
    routes: (app) => {
      const guards = createGuards(deps);
      registerEventRoutes(app, { service: deps.events, guards, venueId: deps.venueId, publicUrl: deps.publicUrl });
      registerEventDraftRoutes(app, { service: deps.events, auth: deps.auth, venueId: deps.venueId });
      registerPageRoutes(app, { service: deps.pages, guards, venueId: deps.venueId });
      registerMediaRoutes(app, { service: deps.media, guards });
      registerSocialPostRoutes(app, { service: deps.socialPosts, guards });
      registerAnnouncementRoutes(app, { service: deps.announcements, guards, venueId: deps.venueId });
    },
  });
}
