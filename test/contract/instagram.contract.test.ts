import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInstagram } from '../../src/adapters/instagram.js';
import { startWiremock, type Wiremock } from '../wiremock.js';

let wiremock: Wiremock;
beforeAll(async () => {
  wiremock = await startWiremock('instagram');
});
afterAll(() => wiremock.stop());

const publish = (caption: string) =>
  createInstagram({ url: `${wiremock.url}/v21.0/dev`, token: 'dev-token' }).publish(
    'https://pedir.bp.localhost/media/dish.webp',
    caption,
  );

describe('Instagram Graph API', () => {
  it('creates the picture and then publishes it', async () => {
    await publish('Plato del día');
    const { body, headers } = await wiremock.lastRequest();
    expect(JSON.parse(body)).toEqual({ creation_id: '17900000000000001' });
    expect(headers['authorization']).toBe('Bearer dev-token');
  });

  it('rejects with its status when a value is not valid', async () => {
    await expect(publish('error-case')).rejects.toThrow('instagram_400');
  });
});
