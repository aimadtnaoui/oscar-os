CREATE TABLE habit_days (
  habit_id INT UNSIGNED NOT NULL,
  local_day DATE NOT NULL,
  completed TINYINT UNSIGNED NOT NULL CHECK (completed IN (0,1)),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (habit_id, local_day),
  INDEX day_lookup (local_day),
  FOREIGN KEY (habit_id) REFERENCES habits(id)
) ENGINE=InnoDB;
