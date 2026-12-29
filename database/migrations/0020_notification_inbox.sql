CREATE TABLE notification_inbox (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_key CHAR(64) CHARACTER SET ascii NOT NULL UNIQUE,
  category VARCHAR(24) CHARACTER SET ascii NOT NULL,
  detail TEXT CHARACTER SET utf8mb4 NOT NULL,
  created_ms BIGINT UNSIGNED NOT NULL,
  seen TINYINT UNSIGNED NOT NULL CHECK (seen IN (0,1)),
  removed TINYINT UNSIGNED NOT NULL CHECK (removed IN (0,1)),
  INDEX inbox_unread (removed, seen, id)
) ENGINE=InnoDB;
