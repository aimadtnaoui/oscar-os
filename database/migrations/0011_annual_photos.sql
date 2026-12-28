CREATE TABLE annual_photos (
  change_id INT UNSIGNED PRIMARY KEY,
  jpeg MEDIUMBLOB NOT NULL,
  FOREIGN KEY (change_id) REFERENCES annual_changes(id)
) ENGINE=InnoDB;
