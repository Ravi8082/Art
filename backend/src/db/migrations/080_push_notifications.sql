CREATE TABLE IF NOT EXISTS push_devices (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  installation_id CHAR(36) NOT NULL,
  expo_push_token VARCHAR(255) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  platform ENUM('ios','android') NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_push_device_installation(user_id, installation_id),
  INDEX idx_push_devices_active_user(user_id, active),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_notifications (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  type VARCHAR(80) NOT NULL,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  data JSON NULL,
  idempotency_key VARCHAR(191) NOT NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_notification_idempotency(user_id, idempotency_key),
  INDEX idx_user_notifications_inbox(user_id, created_at, id),
  INDEX idx_user_notifications_unread(user_id, read_at, created_at),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS push_deliveries (
  id CHAR(36) PRIMARY KEY,
  notification_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  status ENUM('QUEUED','SENDING','ACCEPTED','SENT','FAILED') NOT NULL DEFAULT 'QUEUED',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  receipt_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  receipt_id VARCHAR(128) NULL,
  receipt_due_at DATETIME NULL,
  claim_token CHAR(36) NULL,
  locked_until DATETIME NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at DATETIME NULL,
  UNIQUE KEY uq_push_delivery_notification_device(notification_id, device_id),
  INDEX idx_push_delivery_due(status, next_attempt_at),
  INDEX idx_push_delivery_receipt(status, receipt_due_at),
  INDEX idx_push_delivery_claim(claim_token),
  FOREIGN KEY(notification_id) REFERENCES user_notifications(id) ON DELETE CASCADE,
  FOREIGN KEY(device_id) REFERENCES push_devices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notification_reminder_jobs (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  event_id CHAR(36) NOT NULL,
  reminder_type ENUM('EXHIBITION_30_DAY','EXHIBITION_24_HOUR') NOT NULL,
  scheduled_at DATETIME NOT NULL,
  status ENUM('PENDING','PROCESSING','COMPLETED','FAILED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NOT NULL,
  claim_token CHAR(36) NULL,
  locked_until DATETIME NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  UNIQUE KEY uq_notification_reminder_user_event(user_id, event_id, reminder_type),
  INDEX idx_notification_reminder_due(status, next_attempt_at),
  INDEX idx_notification_reminder_claim(claim_token),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
);
