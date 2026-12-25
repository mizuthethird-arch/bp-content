import type { Express } from 'express';
import { z } from 'zod';
import type { SocialPostsService } from '../application/social-posts.service.js';
import { actorOf } from './actor.js';
import { readArchived } from './archived.js';
import { readBody, refuse } from './body.js';
import type { Guards } from './guards.js';

const input = z.strictObject({
  caption: z.string().trim().min(1).max(2200),
  image_id: z.uuid(),
  scheduled_at: z.iso.datetime({ offset: true }),
});
const BODY_MESSAGE = 'caption is 1 to 2200 characters, image_id is an uploaded image and scheduled_at is ISO 8601';

const REFUSALS = {
  feature_disabled: { status: 409, code: 'feature_disabled', message: 'Instagram posts are turned off' },
  in_the_past: { status: 422, code: 'validation_error', message: 'scheduled_at must be in the future' },
  no_image: { status: 404, code: 'not_found', message: 'No such image' },
} as const;

/** Registers the Instagram posts of the panel (content.manage, with CSRF for changes). */
export function registerSocialPostRoutes(app: Express, deps: { service: SocialPostsService; guards: Guards }): void {
  const { service, guards } = deps;
  const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

  app.get('/api/v1/social/posts', guards.manager, async (req, res) => {
    const isArchived = readArchived(req, res);
    if (isArchived === null) return;
    const { venueId } = actorOf(req, res, guards.staffCookie);
    res.json({ items: await (isArchived ? service.archived(venueId) : service.list(venueId)) });
  });

  app.post('/api/v1/social/posts', guards.manager, guards.csrf, async (req, res) => {
    const body = readBody(req, res, input, BODY_MESSAGE);
    if (body === null) return;
    const result = await service.schedule(actorOf(req, res, guards.staffCookie), body);
    if (typeof result !== 'string') return void res.status(201).json(result);
    const { status, code, message } = REFUSALS[result];
    refuse(res, status, code, message);
  });

  app.delete('/api/v1/social/posts/:id', guards.manager, guards.csrf, async (req, res) => {
    const id = req.params['id'];
    if (isId(id) && (await service.remove(actorOf(req, res, guards.staffCookie), id)))
      return void res.status(204).end();
    refuse(res, 404, 'not_found', 'No such post, or it is being published');
  });

  app.post('/api/v1/social/posts/:id/retry', guards.manager, guards.csrf, async (req, res) => {
    const id = req.params['id'];
    const post = isId(id) ? await service.retry(actorOf(req, res, guards.staffCookie).venueId, id) : null;
    if (post === null) return refuse(res, 404, 'not_found', 'No such post, or it did not fail');
    res.json(post);
  });
}
