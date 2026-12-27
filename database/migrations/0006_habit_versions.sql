CREATE TABLE habit_versions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  habit_id INT UNSIGNED NOT NULL,
  effective_on DATE NOT NULL,
  name VARCHAR(120) CHARACTER SET utf8mb4 NOT NULL,
  weekdays TINYINT UNSIGNED NOT NULL CHECK (weekdays BETWEEN 1 AND 127),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (habit_id) REFERENCES habits(id),
  INDEX habit_effective (habit_id, effective_on, id)
) ENGINE=InnoDB;
