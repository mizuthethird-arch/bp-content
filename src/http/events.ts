import { AppError } from '@barpraza/service-kit';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { EventsService } from '../application/events.service.js';
import { CATEGORIES, STATUSES } from '../domain/event.js';
import { toIcs } from '../domain/ics.js';
import type { EventData } from '../infrastructure/events.repository.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import type { Guards } from './guards.js';

const when = z.iso.datetime({ offset: true });
const fields = {
  title: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  description: z.string().max(2000),
  starts_at: when,
  ends_at: when.nullable(),
  location: z.string().trim().min(1).max(80).nullable(),
  capacity: z.int().min(1).max(10000).nullable(),
  image_url: z
    .union([z.url({ protocol: /^https$/ }), z.string().regex(/^\/media\/content\/[0-9a-f-]{36}\/1600\.webp$/)])
    .pipe(z.string().max(500))
    .nullable(),
  featured: z.boolean(),
  rsvp_enabled: z.boolean(),
  status: z.enum(STATUSES),
  publish_at: when.nullable(),
};

const input = z.strictObject({
  ...fields,
  description: fields.description.default(''),
  ends_at: fields.ends_at.default(null),
  location: fields.location.default(null),
  capacity: fields.capacity.default(null),
  image_url: fields.image_url.default(null),
  featured: fields.featured.default(false),
  rsvp_enabled: fields.rsvp_enabled.default(false),
  publish_at: fields.publish_at.default(null),
});
const patch = z
  .strictObject(fields)
  .partial()
  .refine((value) => Object.keys(value).length > 0);
const id = z.uuid();
const filter = z.object({ category: z.enum(CATEGORIES).optional(), status: z.enum(STATUSES).optional() });

const BODY_MESSAGE =
  'title, category, starts_at and status are required; dates are ISO 8601, image_url is https or an uploaded image, capacity is 1 to 10000';

const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());

/** Stores every date in UTC, as the database and the answers keep them. */
function normalise<T extends Partial<EventData>>(data: T): T {
  const out = { ...data };
  if (out.starts_at !== undefined) out.starts_at = String(iso(out.starts_at));
  if (out.ends_at !== undefined) out.ends_at = iso(out.ends_at);
  if (out.publish_at !== undefined) out.publish_at = iso(out.publish_at);
  return out;
}

export interface EventRouteDeps {
  service: EventsService;
  guards: Guards;
  /** The venue the public routes answer for. */
  venueId: string;
  /** Base URL of the public site, for the link in the calendar file. */
  publicUrl: string;
}

/** Registers the public agenda, the calendar file and the panel's event management (content.manage, with CSRF). */
export function registerEventRoutes(app: Express, { service, guards, venueId, publicUrl }: EventRouteDeps): void {
  const missing = () => new AppError('not_found', 'No such event');

  function idOf(req: Request, res: Response): string | null {
    const parsed = id.safeParse(req.params['id']);
    if (parsed.success) return parsed.data;
    refuse(res, 404, 'not_found', 'No such event');
    return null;
  }

  function filterOf(req: Request, res: Response) {
    const parsed = filter.safeParse(req.query);
    if (parsed.success) return parsed.data;
    refuse(res, 422, 'validation_error', 'category or status is not known');
    return null;
  }

  app.get('/api/v1/events', async (req, res) => {
    const wanted = filterOf(req, res);
    if (wanted === null) return;
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ items: await service.agenda(venueId, wanted.category) });
  });

  app.get('/api/v1/content/events', guards.manager, async (req, res) => {
    const wanted = filterOf(req, res);
    if (wanted === null) return;
    res.json({ items: await service.all(actorOf(req, res, guards.staffCookie).venueId, wanted) });
  });

  app.get('/api/v1/events/:file.ics', async (req, res) => {
    const parsed = id.safeParse(req.params['file']);
    const event = parsed.success ? await service.published(venueId, parsed.data) : null;
    if (event === null) throw missing();
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bar-praza-${event.id}.ics"`);
    res.send(toIcs(event, publicUrl));
  });

  app.get('/api/v1/events/:id', async (req, res) => {
    const eventId = idOf(req, res);
    if (eventId === null) return;
    const event = await service.published(venueId, eventId);
    if (event === null) throw missing();
    res.json(event);
  });

  app.post('/api/v1/events', guards.manager, guards.csrf, async (req, res) => {
    const body = readBody(req, res, input, BODY_MESSAGE);
    if (body === null) return;
    const result = await service.create(actorOf(req, res, guards.staffCookie), normalise(body));
    if ('invalid' in result) return refuse(res, 422, 'validation_error', result.invalid);
    res.status(201).json(result);
  });

  app.patch('/api/v1/events/:id', guards.manager, guards.csrf, async (req, res) => {
    const eventId = idOf(req, res);
    if (eventId === null) return;
    const body = readBody(req, res, patch, BODY_MESSAGE);
    if (body === null) return;
    const result = await service.change(
      actorOf(req, res, guards.staffCookie),
      eventId,
      normalise(body as Partial<EventData>),
    );
    if (result === null) throw missing();
    if ('invalid' in result) return refuse(res, 422, 'validation_error', result.invalid);
    res.json(result);
  });

  app.delete('/api/v1/events/:id', guards.manager, guards.csrf, async (req, res) => {
    const eventId = idOf(req, res);
    if (eventId === null) return;
    if (!(await service.remove(actorOf(req, res, guards.staffCookie), eventId))) throw missing();
    res.status(204).end();
  });
}
