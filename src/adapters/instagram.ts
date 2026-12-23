import type { SocialNetwork } from '../ports/social-network.js';

const TIMEOUT_MS = 10_000;

export interface InstagramOptions {
  /** The account in the Graph API, for example https://graph.facebook.com/v21.0/<account>. */
  url: string;
  token: string;
}

/** Publishes on Instagram in its two steps: create the picture, then publish it. */
export function createInstagram({ url, token }: InstagramOptions): SocialNetwork {
  async function call(path: string, body: Record<string, string>): Promise<string> {
    const response = await fetch(`${url}/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw new Error('instagram_unreachable');
    });
    if (!response.ok) throw new Error(`instagram_${String(response.status)}`);
    return ((await response.json()) as { id: string }).id;
  }

  return {
    async publish(imageUrl, caption) {
      const creationId = await call('media', { image_url: imageUrl, caption });
      await call('media_publish', { creation_id: creationId });
    },
  };
}
