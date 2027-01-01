CREATE TABLE moments_grants (
  grant_hash CHAR(64) CHARACTER SET ascii PRIMARY KEY,
  session_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  expires_ms BIGINT UNSIGNED NOT NULL,
  INDEX moments_expiry (expires_ms)
) ENGINE=InnoDB;
