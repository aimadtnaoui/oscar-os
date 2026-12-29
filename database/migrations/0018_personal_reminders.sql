CREATE TABLE personal_reminders (
  reminder_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  local_at CHAR(16) CHARACTER SET ascii NOT NULL,
  title VARCHAR(120) CHARACTER SET utf8mb4 NOT NULL,
  note VARCHAR(500) CHARACTER SET utf8mb4 NOT NULL,
  active TINYINT UNSIGNED NOT NULL CHECK (active IN (0,1)),
  INDEX reminders_due (active, local_at)
) ENGINE=InnoDB;
