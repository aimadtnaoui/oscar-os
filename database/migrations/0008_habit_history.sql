CREATE TABLE habit_history (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  habit_id INT UNSIGNED NOT NULL,
  local_day DATE NOT NULL,
  operation ENUM('create','edit','remove','complete','undo') NOT NULL,
  recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (habit_id) REFERENCES habits(id)
) ENGINE=InnoDB;
