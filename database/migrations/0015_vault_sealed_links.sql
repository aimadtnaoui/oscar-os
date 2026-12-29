CREATE TABLE vault_sealed_links (
  file_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  item_id CHAR(36) CHARACTER SET ascii NOT NULL,
  phase ENUM('staged','linked','removing','purged') NOT NULL,
  INDEX sealed_item (item_id, phase)
) ENGINE=InnoDB;
