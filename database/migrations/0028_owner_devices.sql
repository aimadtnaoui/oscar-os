CREATE TABLE owner_devices (
  session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  public_id CHAR(36) CHARACTER SET ascii NOT NULL UNIQUE,
  label VARCHAR(128) CHARACTER SET utf8mb4 NOT NULL,
  login_ms BIGINT UNSIGNED NOT NULL,
  active_ms BIGINT UNSIGNED NOT NULL,
  trust_hash CHAR(64) CHARACTER SET ascii NULL,
  trust_until BIGINT UNSIGNED NOT NULL,
  INDEX owner_trust (trust_hash)
) ENGINE=InnoDB;
