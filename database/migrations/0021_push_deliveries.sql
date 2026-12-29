CREATE TABLE push_deliveries (
  notice_id INT UNSIGNED NOT NULL,
  device_id CHAR(64) CHARACTER SET ascii NOT NULL,
  phase ENUM('pending','sending','sent','retry','expired','failed','cancelled','unknown') NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL,
  updated_ms BIGINT UNSIGNED NOT NULL,
  next_ms BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (notice_id, device_id),
  FOREIGN KEY (notice_id) REFERENCES notification_inbox(id),
  FOREIGN KEY (device_id) REFERENCES push_devices(device_id),
  INDEX delivery_due (phase, next_ms)
) ENGINE=InnoDB;
