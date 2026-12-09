import { AppError } from '@barpraza/service-kit';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { LOCALES, SLUGS, type PagesService, type Slug } from '../application/pages.service.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import type { Guards } from './guards.js';

const slug = z.enum(SLUGS);
const locale = z.enum(LOCALES);
const input = z.strictObject({ locale, body_md: z.string().max(20000), publish: z.boolean() });

export interface PageRouteDeps {
  service: PagesService;
  guards: Guards;
  /** The venue the public routes answer for. */
  venueId: string;
}

/** Registers the public pages and their editor (content.manage, with CSRF). */
export function registerPageRoutes(app: Express, { service, guards, venueId }: PageRouteDeps): void {
  function slugOf(req: Request, res: Response): Slug | null {
    const parsed = slug.safeParse(req.params['slug']);
    if (parsed.success) return parsed.data;
    refuse(res, 422, 'validation_error', `slug is one of ${SLUGS.join(', ')}`);
    return null;
  }

  app.get('/api/v1/pages/:slug', async (req, res) => {
    const pageSlug = slugOf(req, res);
    if (pageSlug === null) return;
    const wanted = locale.default('es').safeParse(req.query['locale']);
    if (!wanted.success) return refuse(res, 422, 'validation_error', 'locale is es or gl');
    const page = await service.published(venueId, pageSlug, wanted.data);
    if (page === null) throw new AppError('not_found', 'This page has no published text in this locale');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(page);
  });

  app.get('/api/v1/content/pages/:slug', guards.manager, async (req, res) => {
    const pageSlug = slugOf(req, res);
    if (pageSlug === null) return;
    const venue = actorOf(req, res, guards.staffCookie).venueId;
    res.json({ slug: pageSlug, versions: await service.versions(venue, pageSlug) });
  });

  app.put('/api/v1/pages/:slug', guards.manager, guards.csrf, async (req, res) => {
    const pageSlug = slugOf(req, res);
    if (pageSlug === null) return;
    const body = readBody(
      req,
      res,
      input,
      'locale is es or gl, body_md is Markdown up to 20000 characters, publish is true or false',
    );
    if (body === null) return;
    res.json({ slug: pageSlug, versions: await service.save(actorOf(req, res, guards.staffCookie), pageSlug, body) });
  });
}
