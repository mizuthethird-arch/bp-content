CREATE TABLE social_posts (
  id           CHAR(36)      NOT NULL PRIMARY KEY,
  venue_id     CHAR(36)      NOT NULL,
  caption      VARCHAR(2200) NOT NULL,
  image_id     CHAR(36)      NOT NULL,
  scheduled_at DATETIME(3)   NOT NULL,
  status       VARCHAR(10)   NOT NULL DEFAULT 'scheduled',
  started_at   DATETIME(3)   NULL,
  published_at DATETIME(3)   NULL,
  last_error   VARCHAR(100)  NULL,
  created_by   VARCHAR(120)  NOT NULL,
  KEY idx_social_posts_due (status, scheduled_at),
  KEY idx_social_posts_venue (venue_id, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
