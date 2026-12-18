CREATE TABLE media (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  venue_id   CHAR(36)     NOT NULL,
  mime       VARCHAR(20)  NOT NULL,
  bytes      INT UNSIGNED NOT NULL,
  width      INT UNSIGNED NULL,
  height     INT UNSIGNED NULL,
  status     VARCHAR(10)  NOT NULL,
  created_by VARCHAR(120) NOT NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_media_pending (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
