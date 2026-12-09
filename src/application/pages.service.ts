import { withTransaction, type DbPool } from '@barpraza/service-kit';
import { listVersions, saveVersion, type PageVersion } from '../infrastructure/pages.repository.js';
import { audit, type Actor } from './actor.js';

export const SLUGS = ['historia', 'aviso-legal', 'privacidad', 'cookies'] as const;
export const LOCALES = ['es', 'gl'] as const;

export type Slug = (typeof SLUGS)[number];
export type Locale = (typeof LOCALES)[number];

export interface PublicPage {
  slug: Slug;
  locale: Locale;
  body_md: string;
  published_at: string;
}

export interface PagesService {
  /** The published text of one locale, or null when it has none. */
  published(venueId: string, slug: Slug, locale: Locale): Promise<PublicPage | null>;
  versions(venueId: string, slug: Slug): Promise<PageVersion[]>;
  save(actor: Actor, slug: Slug, input: { locale: Locale; body_md: string; publish: boolean }): Promise<PageVersion[]>;
}

/** Historia and the legal pages, in es and gl, each with a draft and a published text. */
export function createPagesService(deps: { pool: DbPool; now?: () => Date }): PagesService {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async published(venueId, slug, locale) {
      const version = (await listVersions(pool, venueId, slug)).find((item) => item.locale === locale);
      if (!version || version.published_md === null) return null;
      return { slug, locale, body_md: version.published_md, published_at: String(version.published_at) };
    },

    versions(venueId, slug) {
      return listVersions(pool, venueId, slug);
    },

    save(actor, slug, input) {
      return withTransaction(pool, async (tx) => {
        const key = { venueId: actor.venueId, slug, locale: input.locale };
        await saveVersion(tx, key, { body: input.body_md, publish: input.publish, by: actor.name, at: now() });
        await audit(tx, actor, {
          action: input.publish ? 'content.page_published' : 'content.page_saved',
          entity: 'page',
          entityId: `${slug}/${input.locale}`,
          data: { body_md: input.body_md.slice(0, 2000) },
        });
        return listVersions(tx, actor.venueId, slug);
      });
    },
  };
}
