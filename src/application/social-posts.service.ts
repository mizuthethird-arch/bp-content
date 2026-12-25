import { randomUUID } from 'node:crypto';
import { withTransaction, type DbPool } from '@barpraza/service-kit';
import { imageKey, mediaUrl } from '../domain/image.js';
import type { IsEnabled } from '../infrastructure/flags.js';
import { lockMedia } from '../infrastructure/media.repository.js';
import {
  claimDuePosts,
  archivePost,
  deletePost,
  failInterrupted,
  insertPost,
  listArchivedPosts,
  listPosts,
  markFailed,
  markPublished,
  readPost,
  rescheduleFailed,
  type SocialPost,
} from '../infrastructure/social-posts.repository.js';
import type { SocialNetwork } from '../ports/social-network.js';
import { audit, type Actor } from './actor.js';

const INTERRUPTED_AFTER_MS = 5 * 60_000;
export const INSTAGRAM_FLAG = 'content.instagram';

export interface SocialPostInput {
  caption: string;
  image_id: string;
  scheduled_at: string;
}

export interface SocialPostsDeps {
  pool: DbPool;
  network: SocialNetwork;
  isEnabled: IsEnabled;
  /** Base URL of the public site, where Instagram reads the picture. */
  publicUrl: string;
  now?: () => Date;
}

/** Publishes the dish of the day on Instagram at its time. A failed post waits for staff to try it again. */
export function createSocialPostsService({ pool, network, isEnabled, publicUrl, ...deps }: SocialPostsDeps) {
  const now = deps.now ?? ((): Date => new Date());

  async function publish(post: SocialPost): Promise<void> {
    try {
      await network.publish(`${publicUrl}${mediaUrl(imageKey(post.image_id))}`, post.caption);
    } catch (error) {
      return markFailed(pool, post.id, (error as Error).message.slice(0, 100));
    }
    await markPublished(pool, post.id, now());
  }

  return {
    list: (venueId: string): Promise<SocialPost[]> => listPosts(pool, venueId),

    archived: (venueId: string): Promise<SocialPost[]> => listArchivedPosts(pool, venueId),

    async schedule(
      actor: Actor,
      input: SocialPostInput,
    ): Promise<SocialPost | 'feature_disabled' | 'in_the_past' | 'no_image'> {
      if (!(await isEnabled(INSTAGRAM_FLAG))) return 'feature_disabled';
      const scheduledAt = new Date(input.scheduled_at);
      if (scheduledAt <= now()) return 'in_the_past';
      return withTransaction(pool, async (tx) => {
        const image = await lockMedia(tx, actor.venueId, input.image_id);
        if (image?.status !== 'ready') return 'no_image';
        const id = randomUUID();
        const { venueId, name } = actor;
        await insertPost(tx, { id, venueId, caption: input.caption, imageId: image.id, scheduledAt, by: name });
        await audit(tx, actor, {
          action: 'content.social_post_scheduled',
          entity: 'social_post',
          entityId: id,
          data: { scheduled_at: scheduledAt.toISOString() },
        });
        return readPost(tx, id);
      });
    },

    /** Cancels a post that is not on Instagram yet and archives a published one, which stays on Instagram. */
    remove: (actor: Actor, id: string): Promise<boolean> =>
      withTransaction(pool, async (tx) => {
        const isCancelled = await deletePost(tx, actor.venueId, id);
        if (!isCancelled && !(await archivePost(tx, actor.venueId, id, now()))) return false;
        await audit(tx, actor, {
          action: isCancelled ? 'content.social_post_cancelled' : 'content.social_post_archived',
          entity: 'social_post',
          entityId: id,
          data: {},
        });
        return true;
      }),

    async retry(venueId: string, id: string): Promise<SocialPost | null> {
      return (await rescheduleFailed(pool, venueId, id, now())) ? readPost(pool, id) : null;
    },

    /** Publishes the posts whose time has come. While the feature is off they wait. */
    async publishDue(): Promise<void> {
      await failInterrupted(pool, new Date(now().getTime() - INTERRUPTED_AFTER_MS));
      if (!(await isEnabled(INSTAGRAM_FLAG))) return;
      const due = await withTransaction(pool, (tx) => claimDuePosts(tx, now()));
      for (const post of due) await publish(post);
    },
  };
}

export type SocialPostsService = ReturnType<typeof createSocialPostsService>;
