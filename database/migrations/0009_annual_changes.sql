CREATE TABLE annual_changes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  year_number SMALLINT UNSIGNED NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii NOT NULL UNIQUE,
  payload_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (year_number) REFERENCES workspace_years(year_number),
  INDEX year_history (year_number, id)
) ENGINE=InnoDB;
