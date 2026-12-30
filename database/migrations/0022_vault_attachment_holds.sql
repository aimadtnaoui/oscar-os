CREATE TABLE vault_attachment_holds (
  file_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  expires_at DATETIME(6) NULL,
  INDEX hold_expiry (expires_at),
  FOREIGN KEY (file_id) REFERENCES vault_sealed_links(file_id)
) ENGINE=InnoDB;
