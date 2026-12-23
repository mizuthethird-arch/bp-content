# bp-content

Content service of Bar Praza: the agenda (events), the announcements and the public pages (Historia, aviso legal, privacidad, cookies). Express 5 on `@barpraza/service-kit`, MySQL 8.4, tests on real containers. Node 22, ESM, pnpm. Contract: `@barpraza/contracts`, `openapi/content.yaml`.

## Routes

| Route                                  | Access                | What it does                                                                     |
| -------------------------------------- | --------------------- | -------------------------------------------------------------------------------- |
| `GET /api/v1/events`                   | public                | Published events that have not ended, soonest first. `?category=` filters.       |
| `GET /api/v1/events/{id}`              | public                | One published event.                                                             |
| `GET /api/v1/events/{id}.ics`          | public                | The calendar file of a published event.                                          |
| `POST /api/v1/events`                  | content.manage + CSRF | Creates an event as draft, scheduled (needs a future `publish_at`) or published. |
| `PATCH /api/v1/events/{id}`            | content.manage + CSRF | Changes any field; the whole event is checked again.                             |
| `DELETE /api/v1/events/{id}`           | content.manage + CSRF | Deletes an event.                                                                |
| `GET /api/v1/content/events`           | content.manage        | Every event for the panel. `?category=` and `?status=` filter.                   |
| `GET /api/v1/pages/{slug}`             | public                | The published Markdown of a page. `?locale=es` (default) or `gl`.                |
| `PUT /api/v1/pages/{slug}`             | content.manage + CSRF | Saves the draft of one locale; `publish: true` also publishes it.                |
| `GET /api/v1/content/pages/{slug}`     | content.manage        | Draft and published text of every locale, for the editor.                        |
| `GET /api/v1/announcements`            | public                | Announcements switched on that have not ended, newest first.                     |
| `GET /api/v1/content/announcements`    | content.manage        | Every announcement for the panel.                                                |
| `POST /api/v1/announcements`           | content.manage + CSRF | Creates an announcement (es and gl text, `active`, optional `ends_at`).          |
| `PATCH /api/v1/announcements/{id}`     | content.manage + CSRF | Changes the texts, the end or switches it on or off.                             |
| `DELETE /api/v1/announcements/{id}`    | content.manage + CSRF | Deletes an announcement.                                                         |
| `GET /api/v1/social/posts`             | content.manage        | The last 100 Instagram posts.                                                    |
| `POST /api/v1/social/posts`            | content.manage + CSRF | Schedules a post with an uploaded image.                                         |
| `DELETE /api/v1/social/posts/{id}`     | content.manage + CSRF | Cancels a post that is not published.                                            |
| `POST /api/v1/social/posts/{id}/retry` | content.manage + CSRF | Tries a failed post again.                                                       |

`agenda.published` goes out through the outbox when an event becomes published. A scheduled event is published by a check every 30 seconds once its `publish_at` has come. Every change writes an `audit.entry`.

## Instagram

A check every 30 seconds publishes the posts whose time has come. A post that fails stays as failed until staff tries it again or publishes it by hand, so nothing goes out twice. The flag `content.instagram` of bp-ops turns it on. Settings: `INSTAGRAM_URL` (the account), `INSTAGRAM_TOKEN`, `IDENTITY_URL`, `OPS_URL` and `SERVICE_CLIENT_SECRET_FILE`. The default is WireMock. The real Instagram only takes JPEG and the copies of the site are WebP, so a JPEG copy is needed before a real account is connected.

## Run the tests (Docker only)

```bash
sh scripts/docker-test.sh "pnpm coverage"
```

The script joins the bp-platform network to reach Verdaccio, mounts the Docker socket for Testcontainers and runs install and the command in `node:22-alpine`. Coverage must stay at 98%.

## Build the image

```bash
docker build --target runtime -t bp-content .
```

## CI

`.github/workflows/ci.yml` calls the shared `service-ci.yml` of bp-platform. It needs the repo secret `BP_READ_TOKEN` (read access to bp-platform and bp-shared).
