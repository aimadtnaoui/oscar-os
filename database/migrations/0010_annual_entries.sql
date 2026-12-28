CREATE TABLE annual_entries (
  change_id INT UNSIGNED NOT NULL,
  entity_key CHAR(36) CHARACTER SET ascii NOT NULL,
  entry_type VARCHAR(24) CHARACTER SET ascii NOT NULL,
  goal_key CHAR(36) CHARACTER SET ascii NULL,
  event_day DATE NULL,
  amount_centimes BIGINT NULL CHECK (amount_centimes >= 0),
  details TEXT CHARACTER SET utf8mb4 NOT NULL CHECK (JSON_VALID(details)),
  removed TINYINT UNSIGNED NOT NULL CHECK (removed IN (0,1)),
  PRIMARY KEY (change_id, entity_key),
  INDEX entity_history (entity_key, change_id),
  FOREIGN KEY (change_id) REFERENCES annual_changes(id)
) ENGINE=InnoDB;
