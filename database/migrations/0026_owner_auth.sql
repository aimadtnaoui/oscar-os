CREATE TABLE owner_auth (
  id TINYINT UNSIGNED PRIMARY KEY,
  pin_hash VARCHAR(180) CHARACTER SET ascii NULL,
  word_hashes TEXT CHARACTER SET ascii NULL,
  answer_hash VARCHAR(180) CHARACTER SET ascii NULL,
  lock_minutes SMALLINT NOT NULL,
  recovery_hash CHAR(64) CHARACTER SET ascii NULL,
  recovery_until BIGINT UNSIGNED NULL,
  recovery_device CHAR(64) CHARACTER SET ascii NULL
) ENGINE=InnoDB;
