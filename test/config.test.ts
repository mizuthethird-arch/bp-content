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
  S3_ENDPOINT: 'http://seaweedfs:8333',
  S3_PUBLIC_ENDPOINT: 'https://media.bp.localhost',
  S3_ACCESS_KEY_ID: 'bp-content',
  S3_SECRET_ACCESS_KEY: 'secret',
  IDENTITY_URL: 'http://identity:3000',
  OPS_URL: 'http://ops:3000',
  SERVICE_CLIENT_SECRET: 'secret',
};

describe('loadContentConfig', () => {
  it('reads the content settings and splits the allowed origins', () => {
    const config = loadContentConfig(base);
    expect(config.CSRF_ALLOWED_ORIGINS).toEqual(['https://bp.localhost', 'https://admin.localhost']);
    expect(config.PUBLIC_URL).toBe('https://bp.localhost');
    expect(config.STAFF_COOKIE).toBe('__Host-bp_s_at');
  });

  it('reads the bucket settings and defaults the bucket to bp-media', () => {
    const config = loadContentConfig(base);
    expect(config.S3_BUCKET).toBe('bp-media');
    expect(config.S3_PUBLIC_ENDPOINT).toBe('https://media.bp.localhost');
  });

  it('refuses missing bucket keys', () => {
    expect(() => loadContentConfig({ ...base, S3_ACCESS_KEY_ID: '' })).toThrow();
  });

  it('refuses a missing public URL', () => {
    expect(() => loadContentConfig({ ...base, PUBLIC_URL: '' })).toThrow();
  });
});
