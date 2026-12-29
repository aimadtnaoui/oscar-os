CREATE TABLE vault_methods (
  method_name VARCHAR(16) CHARACTER SET ascii PRIMARY KEY,
  salt CHAR(24) CHARACTER SET ascii NOT NULL,
  protected_data TEXT CHARACTER SET ascii NOT NULL,
  failures INT UNSIGNED NOT NULL,
  retry_ms BIGINT UNSIGNED NOT NULL,
  verified_session CHAR(64) CHARACTER SET ascii NULL,
  verified_until BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB;
