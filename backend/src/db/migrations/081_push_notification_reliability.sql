ALTER TABLE push_deliveries
  MODIFY COLUMN status ENUM('QUEUED','SENDING','ACCEPTED','SENT','FAILED','UNCERTAIN') NOT NULL DEFAULT 'QUEUED',
  ADD INDEX idx_push_delivery_retention(created_at);

ALTER TABLE user_notifications
  ADD INDEX idx_user_notifications_retention(created_at);

ALTER TABLE notification_reminder_jobs
  ADD INDEX idx_notification_reminder_retention(status,created_at);

CREATE TABLE IF NOT EXISTS push_notification_outbox (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  type VARCHAR(80) NOT NULL,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  data JSON NULL,
  idempotency_key VARCHAR(191) NOT NULL,
  status ENUM('PENDING','PROCESSING','COMPLETED','FAILED') NOT NULL DEFAULT 'PENDING',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claim_token CHAR(36) NULL,
  locked_until DATETIME NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  UNIQUE KEY uq_push_outbox_idempotency(user_id,idempotency_key),
  INDEX idx_push_outbox_due(status,next_attempt_at),
  INDEX idx_push_outbox_retention(status,created_at),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
