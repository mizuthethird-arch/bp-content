import type { Express } from 'express';
import { z } from 'zod';
import type { MediaService } from '../application/media.service.js';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../domain/image.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import type { Guards } from './guards.js';

const request = z.strictObject({
  content_type: z.enum(IMAGE_TYPES),
  bytes: z.int().min(1).max(MAX_IMAGE_BYTES),
});

/** Registers the image upload in two steps: a signed upload URL, then the confirmation that makes the image public. */
export function registerMediaRoutes(app: Express, deps: { service: MediaService; guards: Guards }): void {
  const { service, guards } = deps;

  app.post('/api/v1/media/uploads', guards.manager, guards.csrf, async (req, res) => {
    const body = readBody(req, res, request, 'content_type is jpeg, png or webp and bytes is 1 to 8388608');
    if (body === null) return;
    res.json(await service.requestUpload(actorOf(req, res, guards.staffCookie), body.content_type, body.bytes));
  });

  app.post('/api/v1/media/uploads/:id/confirm', guards.manager, guards.csrf, async (req, res) => {
    const result = await service.confirm(actorOf(req, res, guards.staffCookie), String(req.params['id']));
    if (result === null) return refuse(res, 404, 'not_found', 'The upload does not exist');
    if ('invalid' in result) return refuse(res, 422, 'validation_error', result.invalid);
    res.json(result);
  });
}
