import type { createAuth } from '@barpraza/service-kit';
import type { Express } from 'express';
import { z } from 'zod';
import type { EventsService } from '../application/events.service.js';
import { CATEGORIES } from '../domain/event.js';
import { readBody } from './body.js';
import { refuseCookies } from './refuse-cookies.js';

const SYSTEM_ACTOR = { staffId: '00000000-0000-4000-8000-000000000000', name: 'Bar Praza' };

const draftSchema = z.strictObject({
  source_ref: z.string().min(1).max(100),
  title: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  description: z.string().max(2000).default(''),
  starts_at: z.iso.datetime({ offset: true }),
});

export interface EventDraftRouteDeps {
  service: Pick<EventsService, 'draftOnce'>;
  auth: Pick<ReturnType<typeof createAuth>, 'requireService'>;
  venueId: string;
}

/** POST /internal/event-drafts: a service leaves a draft event for the owner, once for each source (events.draft). */
export function registerEventDraftRoutes(app: Express, { service, auth, venueId }: EventDraftRouteDeps): void {
  app.post('/internal/event-drafts', refuseCookies, auth.requireService('events.draft'), async (req, res) => {
    const body = readBody(req, res, draftSchema, 'source_ref, title, category and starts_at are required');
    if (body === null) return;
    const { source_ref: sourceRef, ...event } = body;
    const actor = { ...SYSTEM_ACTOR, venueId, requestId: String(res.locals['requestId']) };
    const created = await service.draftOnce(actor, sourceRef, {
      ...event,
      starts_at: new Date(event.starts_at).toISOString(),
      ends_at: null,
      location: null,
      capacity: null,
      image_url: null,
      featured: false,
      rsvp_enabled: false,
      status: 'draft',
      publish_at: null,
    });
    res.json({ created });
  });
}
