CREATE TABLE announcements (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  venue_id   CHAR(36)     NOT NULL,
  text_es    VARCHAR(160) NOT NULL,
  text_gl    VARCHAR(160) NOT NULL,
  active     BOOLEAN      NOT NULL DEFAULT FALSE,
  ends_at    DATETIME(3)  NULL,
  updated_by VARCHAR(120) NOT NULL,
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_announcements_venue (venue_id, active, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
