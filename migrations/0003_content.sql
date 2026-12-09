CREATE TABLE events (
  id           CHAR(36)      NOT NULL PRIMARY KEY,
  venue_id     CHAR(36)      NOT NULL,
  title        VARCHAR(120)  NOT NULL,
  category     VARCHAR(20)   NOT NULL,
  description  TEXT          NOT NULL,
  starts_at    DATETIME(3)   NOT NULL,
  ends_at      DATETIME(3)   NULL,
  location     VARCHAR(80)   NULL,
  capacity     INT UNSIGNED  NULL,
  image_url    VARCHAR(500)  NULL,
  featured     BOOLEAN       NOT NULL DEFAULT FALSE,
  rsvp_enabled BOOLEAN       NOT NULL DEFAULT FALSE,
  status       VARCHAR(10)   NOT NULL,
  publish_at   DATETIME(3)   NULL,
  published_at DATETIME(3)   NULL,
  updated_at   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_events_agenda (venue_id, status, starts_at),
  KEY idx_events_due (status, publish_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pages (
  venue_id     CHAR(36)     NOT NULL,
  slug         VARCHAR(20)  NOT NULL,
  locale       CHAR(2)      NOT NULL,
  draft_md     MEDIUMTEXT   NOT NULL,
  published_md MEDIUMTEXT   NULL,
  published_at DATETIME(3)  NULL,
  updated_by   VARCHAR(120) NOT NULL,
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (venue_id, slug, locale)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
