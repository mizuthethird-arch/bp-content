import { loadConfig, type EnvSource } from '@barpraza/service-kit';
import { z } from 'zod';

/** Reads the settings of bp-content on top of the common ones. */
export function loadContentConfig(source: EnvSource = process.env) {
  return loadConfig(
    {
      VENUE_ID: z.string().min(1),
      VALKEY_URL: z.url(),
      PUBLIC_URL: z.url(),
      S3_ENDPOINT: z.url(),
      S3_PUBLIC_ENDPOINT: z.url(),
      S3_BUCKET: z.string().min(1).default('bp-media'),
      S3_ACCESS_KEY_ID: z.string().min(1),
      S3_SECRET_ACCESS_KEY: z.string().min(1),
      JWKS_URL: z.url(),
      JWT_ISSUER: z.string().min(1),
      IDENTITY_URL: z.url(),
      OPS_URL: z.url(),
      SERVICE_CLIENT_SECRET: z.string().min(1),
      INSTAGRAM_URL: z.url().default('http://wiremock:8080/instagram/v21.0/dev'),
      INSTAGRAM_TOKEN: z.string().min(1).default('dev'),
      STAFF_COOKIE: z.string().min(1).default('__Host-bp_s_at'),
      CSRF_COOKIE: z.string().min(1).default('__Host-bp_csrf'),
      CSRF_ALLOWED_ORIGINS: z
        .string()
        .min(1)
        .transform((value) => value.split(',').map((origin) => origin.trim())),
    },
    source,
  );
}
