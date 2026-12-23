import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createInstagram } from '../src/adapters/instagram.js';

let server: Server;
let url: string;
let failing: string;
let seen: string[];

beforeEach(async () => {
  seen = [];
  failing = '';
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      seen.push(`${String(req.url)} ${String(req.headers.authorization)} ${body}`);
      res.writeHead(req.url === failing ? 400 : 200).end('{"id":"17900"}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v21.0/dev`;
});
afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

const publish = (address: string) =>
  createInstagram({ url: address, token: 'dev' }).publish('https://bp.localhost/a.webp', 'Pulpo');

it('creates the picture and publishes it', async () => {
  await publish(url);
  expect(seen).toEqual([
    '/v21.0/dev/media Bearer dev {"image_url":"https://bp.localhost/a.webp","caption":"Pulpo"}',
    '/v21.0/dev/media_publish Bearer dev {"creation_id":"17900"}',
  ]);
});

it('tells the answer of a refusal, and when Instagram cannot be reached', async () => {
  failing = '/v21.0/dev/media';
  await expect(publish(url)).rejects.toThrow('instagram_400');
  expect(seen).toHaveLength(1);
  failing = '/v21.0/dev/media_publish';
  await expect(publish(url)).rejects.toThrow('instagram_400');
  await expect(publish('http://127.0.0.1:1')).rejects.toThrow('instagram_unreachable');
});
