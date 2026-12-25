import { AppError } from '@barpraza/service-kit';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { AnnouncementsService } from '../application/announcements.service.js';
import type { AnnouncementData } from '../infrastructure/announcements.repository.js';
import { actorOf } from './actor.js';
import { readArchived } from './archived.js';
import { readBody, refuse } from './body.js';
import type { Guards } from './guards.js';

const text = z.string().trim().min(1).max(160);
const endsAt = z.iso
  .datetime({ offset: true })
  .nullable()
  .transform((value) => (value === null ? null : new Date(value).toISOString()));
const input = z.strictObject({
  text_es: text,
  text_gl: text,
  active: z.boolean().default(false),
  ends_at: endsAt.default(null),
});
const patch = z
  .strictObject({ text_es: text, text_gl: text, active: z.boolean(), ends_at: endsAt })
  .partial()
  .refine((value) => Object.keys(value).length > 0);
const id = z.uuid();
const BODY_MESSAGE =
  'text_es and text_gl are 1 to 160 characters, active is true or false, ends_at is ISO 8601 or null';

export interface AnnouncementRouteDeps {
  service: AnnouncementsService;
  guards: Guards;
  /** The venue the public route answers for. */
  venueId: string;
}

/** Registers the public announcements and their management (content.manage, with CSRF). */
export function registerAnnouncementRoutes(app: Express, { service, guards, venueId }: AnnouncementRouteDeps): void {
  const missing = () => new AppError('not_found', 'No such announcement');

  function idOf(req: Request, res: Response): string | null {
    const parsed = id.safeParse(req.params['id']);
    if (parsed.success) return parsed.data;
    refuse(res, 404, 'not_found', 'No such announcement');
    return null;
  }

  app.get('/api/v1/announcements', async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ items: await service.live(venueId) });
  });

  app.get('/api/v1/content/announcements', guards.manager, async (req, res) => {
    const isArchived = readArchived(req, res);
    if (isArchived === null) return;
    const { venueId: staffVenue } = actorOf(req, res, guards.staffCookie);
    res.json({ items: await (isArchived ? service.archived(staffVenue) : service.all(staffVenue)) });
  });

  app.post('/api/v1/announcements', guards.manager, guards.csrf, async (req, res) => {
    const body = readBody(req, res, input, BODY_MESSAGE);
    if (body === null) return;
    const result = await service.create(actorOf(req, res, guards.staffCookie), body);
    if ('invalid' in result) return refuse(res, 422, 'validation_error', result.invalid);
    res.status(201).json(result);
  });

  app.patch('/api/v1/announcements/:id', guards.manager, guards.csrf, async (req, res) => {
    const announcementId = idOf(req, res);
    if (announcementId === null) return;
    const body = readBody(req, res, patch, BODY_MESSAGE);
    if (body === null) return;
    const result = await service.change(
      actorOf(req, res, guards.staffCookie),
      announcementId,
      body as Partial<AnnouncementData>,
    );
    if (result === null) throw missing();
    if ('invalid' in result) return refuse(res, 422, 'validation_error', result.invalid);
    res.json(result);
  });

  app.delete('/api/v1/announcements/:id', guards.manager, guards.csrf, async (req, res) => {
    const announcementId = idOf(req, res);
    if (announcementId === null) return;
    if (!(await service.archive(actorOf(req, res, guards.staffCookie), announcementId))) throw missing();
    res.status(204).end();
  });
}
