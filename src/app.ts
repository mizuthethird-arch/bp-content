import { createService, pingBroker, pingDb, type Broker, type DbPool } from '@barpraza/service-kit';
import type { Express } from 'express';
import type { Logger } from 'pino';
import type { EventsService } from './application/events.service.js';
import type { PagesService } from './application/pages.service.js';
import { registerEventRoutes } from './http/events.js';
import { createGuards, type GuardDeps } from './http/guards.js';
import { registerPageRoutes } from './http/pages.js';

export interface AppDeps extends GuardDeps {
  serviceName: string;
  pool: DbPool;
  logger: Logger;
  broker: Broker;
  events: EventsService;
  pages: PagesService;
  /** The venue the public routes answer for. */
  venueId: string;
  /** Base URL of the public site. */
  publicUrl: string;
}

/** Builds bp-content: the health routes of service-kit (/readyz checks MySQL and RabbitMQ), the agenda and the pages. */
export function buildApp(deps: AppDeps): Express {
  return createService({
    serviceName: deps.serviceName,
    logger: deps.logger,
    ping: () => pingDb(deps.pool),
    pingBroker: () => pingBroker(deps.broker),
    routes: (app) => {
      const guards = createGuards(deps);
      registerEventRoutes(app, { service: deps.events, guards, venueId: deps.venueId, publicUrl: deps.publicUrl });
      registerPageRoutes(app, { service: deps.pages, guards, venueId: deps.venueId });
    },
  });
}
