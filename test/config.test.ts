import { describe, expect, it } from 'vitest';
import { loadContentConfig } from '../src/config.js';

const base = {
  SERVICE_NAME: 'bp-content',
  DB_HOST: 'mysql',
  DB_NAME: 'content',
  DB_USER: 'content',
  DB_PASSWORD: 'secret',
  RABBITMQ_URL: 'amqp://content:content@rabbitmq:5672/bp',
  VENUE_ID: '11111111-1111-1111-1111-111111111111',
  VALKEY_URL: 'redis://valkey:6379',
  JWKS_URL: 'http://identity:3000/.well-known/jwks.json',
  JWT_ISSUER: 'https://identity.barpraza.test',
  CSRF_ALLOWED_ORIGINS: 'https://bp.localhost, https://admin.localhost',
  PUBLIC_URL: 'https://bp.localhost',
};

describe('loadContentConfig', () => {
  it('reads the content settings and splits the allowed origins', () => {
    const config = loadContentConfig(base);
    expect(config.CSRF_ALLOWED_ORIGINS).toEqual(['https://bp.localhost', 'https://admin.localhost']);
    expect(config.PUBLIC_URL).toBe('https://bp.localhost');
    expect(config.STAFF_COOKIE).toBe('__Host-bp_s_at');
  });

  it('refuses a missing public URL', () => {
    expect(() => loadContentConfig({ ...base, PUBLIC_URL: '' })).toThrow();
  });
});
