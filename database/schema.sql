-- laundrytrack (xampp edition) database schema.
-- the app runs this file by itself the first time it is opened, so importing it by hand is optional.
-- (manual import: phpmyadmin > import tab, or: mysql -u root < database/schema.sql)
-- it replaces the firestore collections of the flutter version.

CREATE DATABASE IF NOT EXISTS laundrytrack CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE laundrytrack;

-- shops/{shopid}
CREATE TABLE IF NOT EXISTS shops (
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  status      ENUM('trial','active','suspended') NOT NULL DEFAULT 'trial',
  plan        VARCHAR(40)  NOT NULL DEFAULT 'starter',
  valid_until DATETIME     NOT NULL,
  prices_set  TINYINT(1)   NOT NULL DEFAULT 0, -- 1 once the owner has edited services or prices
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- users/{uid}
CREATE TABLE IF NOT EXISTS users (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id          VARCHAR(64)  NULL,
  username         VARCHAR(30)  NOT NULL, -- what the person types to sign in
  name             VARCHAR(120) NOT NULL, -- the same as username, kept for older records
  email            VARCHAR(190) NULL,     -- optional; can also be used to sign in
  password_hash    VARCHAR(255) NOT NULL,
  role             ENUM('owner','staff','rider','customer','disabled') NOT NULL DEFAULT 'staff',
  default_password TINYINT(1)   NOT NULL DEFAULT 0,
  last_login       DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_shop (shop_id),
  CONSTRAINT fk_users_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/settings/prices (a row exists once the owner has saved prices)
CREATE TABLE IF NOT EXISTS shop_prices (
  shop_id        VARCHAR(64) NOT NULL PRIMARY KEY,
  wash           INT UNSIGNED NOT NULL,
  dry            INT UNSIGNED NOT NULL,
  both_price     INT UNSIGNED NOT NULL,
  shop_detergent INT UNSIGNED NOT NULL,
  CONSTRAINT fk_prices_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/branding/published
CREATE TABLE IF NOT EXISTS shop_branding (
  shop_id       VARCHAR(64) NOT NULL PRIMARY KEY,
  primary_color CHAR(7)     NOT NULL,
  published_at  DATETIME    NOT NULL,
  CONSTRAINT fk_branding_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/meta/counters (last order number used; the first order is #1001)
CREATE TABLE IF NOT EXISTS shop_counters (
  shop_id VARCHAR(64) NOT NULL PRIMARY KEY,
  orders  INT UNSIGNED NOT NULL DEFAULT 1000,
  CONSTRAINT fk_counters_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/orders/{orderid}
CREATE TABLE IF NOT EXISTS orders (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id           VARCHAR(64)  NOT NULL,
  number            INT UNSIGNED NULL,
  customer_name     VARCHAR(120) NOT NULL,
  customer_phone    VARCHAR(40)  NOT NULL,
  customer_key      VARCHAR(40)  NOT NULL,
  service           VARCHAR(40)  NOT NULL DEFAULT 'both', -- code of a row in shop_services
  detergent         VARCHAR(40)  NOT NULL DEFAULT 'own',  -- 'own', 'none', or the code of a row in shop_detergents
  total             INT UNSIGNED NOT NULL DEFAULT 0,
  amount_paid       INT UNSIGNED NOT NULL DEFAULT 0,
  fulfillment       ENUM('delivery','pickup') NOT NULL DEFAULT 'pickup',
  address           VARCHAR(255) NOT NULL DEFAULT '',
  scheduled_at      DATETIME     NULL,
  status            ENUM('received','washing','drying','ready','done') NOT NULL DEFAULT 'received',
  created_at        DATETIME     NOT NULL,
  created_by_name   VARCHAR(120) NOT NULL DEFAULT '',
  created_by_role   VARCHAR(20)  NOT NULL DEFAULT '',
  paid_at           DATETIME     NULL,
  service_amount    INT UNSIGNED NULL,
  detergent_amount  INT UNSIGNED NULL,
  cancelled         TINYINT(1)   NOT NULL DEFAULT 0,
  cancelled_at      DATETIME     NULL,
  cancelled_by      VARCHAR(120) NULL,
  unpaid            TINYINT(1)   NOT NULL DEFAULT 0,
  tracking_token    VARCHAR(40)  NULL,
  UNIQUE KEY uq_orders_number (shop_id, number),
  KEY idx_orders_created (shop_id, created_at),
  KEY idx_orders_customer (shop_id, customer_key),
  KEY idx_orders_status (shop_id, status),
  KEY idx_orders_unpaid (shop_id, unpaid),
  CONSTRAINT fk_orders_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- the "history" array of an order
CREATE TABLE IF NOT EXISTS order_history (
  id       INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id INT UNSIGNED NOT NULL,
  status   ENUM('received','washing','drying','ready','done') NOT NULL,
  at       DATETIME     NOT NULL,
  by_name  VARCHAR(120) NOT NULL DEFAULT '',
  KEY idx_history_order (order_id),
  CONSTRAINT fk_history_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- shops/{shopid}/customers/{phonekey}
CREATE TABLE IF NOT EXISTS customers (
  shop_id       VARCHAR(64)  NOT NULL,
  customer_key  VARCHAR(40)  NOT NULL,
  name          VARCHAR(120) NOT NULL,
  phone         VARCHAR(40)  NOT NULL,
  address       VARCHAR(255) NOT NULL DEFAULT '',
  notes         VARCHAR(1000) NOT NULL DEFAULT '',
  order_count   INT UNSIGNED NOT NULL DEFAULT 0,
  last_order_at DATETIME     NULL,
  PRIMARY KEY (shop_id, customer_key),
  KEY idx_customers_last (shop_id, last_order_at),
  CONSTRAINT fk_customers_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/expenses/{id}
CREATE TABLE IF NOT EXISTS expenses (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id      VARCHAR(64)  NOT NULL,
  category     ENUM('supplies','utilities','transport','wages','other') NOT NULL DEFAULT 'other',
  note         VARCHAR(200) NOT NULL DEFAULT '',
  amount       INT UNSIGNED NOT NULL,
  expense_date DATETIME     NOT NULL,
  created_by   VARCHAR(120) NOT NULL DEFAULT '',
  KEY idx_expenses_date (shop_id, expense_date),
  CONSTRAINT fk_expenses_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- shops/{shopid}/audit/{id}
CREATE TABLE IF NOT EXISTS audit_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id      VARCHAR(64)  NOT NULL,
  at           DATETIME     NOT NULL,
  by_name      VARCHAR(120) NOT NULL,
  by_role      VARCHAR(20)  NOT NULL,
  action       VARCHAR(80)  NOT NULL,
  details      VARCHAR(500) NOT NULL DEFAULT '',
  order_id     INT UNSIGNED NULL,
  order_number INT UNSIGNED NULL,
  KEY idx_audit_at (shop_id, at),
  CONSTRAINT fk_audit_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- failed sign-ins, used to slow down password guessing.
CREATE TABLE IF NOT EXISTS login_attempts (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email        VARCHAR(190) NOT NULL,
  ip           VARCHAR(45)  NOT NULL,
  attempted_at DATETIME     NOT NULL,
  KEY idx_attempts_email (email, attempted_at),
  KEY idx_attempts_ip (ip, attempted_at)
) ENGINE=InnoDB;

-- the services a shop offers and their prices. the owner adds, edits and deletes them in settings.
-- a deleted service stays here with active = 0, so old orders can still show its name.
CREATE TABLE IF NOT EXISTS shop_services (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id        VARCHAR(64)  NOT NULL,
  code           VARCHAR(40)  NOT NULL,
  name           VARCHAR(60)  NOT NULL,
  price          INT UNSIGNED NOT NULL DEFAULT 0,
  uses_detergent TINYINT(1)   NOT NULL DEFAULT 1,
  sort_order     INT          NOT NULL DEFAULT 0,
  active         TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_services_code (shop_id, code),
  KEY idx_services_shop (shop_id, active, sort_order),
  CONSTRAINT fk_services_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- detergent and soap choices with their extra price. "own detergent" and "not needed" are built in and not stored.
-- this is the last table of the schema; the app uses it to tell whether the services update was installed.
CREATE TABLE IF NOT EXISTS shop_detergents (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop_id    VARCHAR(64)  NOT NULL,
  code       VARCHAR(40)  NOT NULL,
  name       VARCHAR(60)  NOT NULL,
  price      INT UNSIGNED NOT NULL DEFAULT 0,
  sort_order INT          NOT NULL DEFAULT 0,
  active     TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_detergents_code (shop_id, code),
  KEY idx_detergents_shop (shop_id, active, sort_order),
  CONSTRAINT fk_detergents_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;
