-- this is the database schema of laundrytrack (xampp edition).
-- this file is run by the app by itself the first time it is opened, so importing it by hand is optional.
-- this is the manual way if it is ever needed: phpmyadmin > import tab, or from the command line: mysql -u root < database/schema.sql
-- this schema replaces the firestore collections of the flutter version, so each table below names the firestore path it came from.
-- this is a map of the tables: shops and users (who owns what), shop_prices shop_branding shop_counters (settings of a shop), orders order_history customers (the daily work), expenses audit_log (money out and the activity record), login_attempts (security), shop_services and shop_detergents (what a shop sells).
-- this part lists the rules of the whole file:
-- this file is safe to run again and again, every statement uses IF NOT EXISTS so tables and data that already exist are never touched
-- this every table uses the InnoDB engine because the foreign keys need it
-- this all text is stored as utf8mb4 so names with accents and emoji are saved correctly
-- this all money columns are whole pesos kept as unsigned integers, there are no centavos anywhere
-- this one database serves many shops, so almost every table has a shop_id and every php query must filter by the shop of the signed in user, ako na bahala sa php na laging may shop_id sa bawat query, dito sa sql ayos na ang mga index para doon
-- this times are stored as DATETIME without a time zone and the screens show them as Philippine time (PHT), the php connection must use the same time zone when it saves and reads them
-- this keep shop_detergents as the LAST table of this file, the app uses it to tell whether the services update was installed

-- this creates the database only when it does not exist yet, with utf8mb4 so any language can be saved
CREATE DATABASE IF NOT EXISTS laundrytrack CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- this selects the database so every table below is created inside it
USE laundrytrack;

-- this is shops, it came from the firestore document shops/{shopid}
-- this has one row per laundry shop and every other table points back to it through shop_id
CREATE TABLE IF NOT EXISTS shops (
  -- this id is the shop code, it is text and not a number, and it is the shop_id used by every other table
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  -- this name is the shop name shown on the sign in page, the menu and the claim slips, the owner can rename it in settings
  name        VARCHAR(120) NOT NULL,
  -- this status tells in which state the shop is, trial is the starting state, active is a running shop and suspended is a shop that was switched off, the php side decides what each state is allowed to do
  status      ENUM('trial','active','suspended') NOT NULL DEFAULT 'trial',
  -- this plan is the name of the subscription plan, starter is the default
  plan        VARCHAR(40)  NOT NULL DEFAULT 'starter',
  -- this valid_until is the date and time when the trial or the paid period ends
  valid_until DATETIME     NOT NULL,
  -- this prices_set is 1 once the owner has edited services or prices, until then the app shows the Set up shop settings card and orders use placeholder prices
  prices_set  TINYINT(1)   NOT NULL DEFAULT 0,
  -- this created_at is when the shop was created, the database fills it in by itself
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- this is users, it came from the firestore document users/{uid}
-- this holds everyone who can sign in: owners, staff, riders and customers
CREATE TABLE IF NOT EXISTS users (
  -- this id is the internal number of the person, the database counts it up by itself (AUTO_INCREMENT)
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id is the shop the person belongs to, it can be empty for an account that is not tied to a shop
  shop_id          VARCHAR(64)  NULL,
  -- this username is what the person types to sign in, it is unique in the whole table (uq_users_username), the rule is 2 to 30 letters, numbers, dots, dashes or underscores
  username         VARCHAR(30)  NOT NULL,
  -- this name is the same as username, it is kept for older records
  name             VARCHAR(120) NOT NULL,
  -- this email is optional, it can also be used to sign in, and when it is filled it must be unique, many empty emails (NULL) are allowed
  email            VARCHAR(190) NULL,
  -- this password_hash keeps only the hash of the password, the real password is never saved, so a lost password cannot be read back and must be reset, ako na bahala sa php na gumamit ng password_hash at password_verify
  password_hash    VARCHAR(255) NOT NULL,
  -- this role decides the access: owner can see expenses, reports, settings and the audit log, staff works with orders and customers, rider and customer are other kinds of accounts the app already knows, and disabled means the access is turned off but the records stay
  role             ENUM('owner','staff','rider','customer','disabled') NOT NULL DEFAULT 'staff',
  -- this default_password is 1 while the person still uses the temporary password given by the owner, so the app can ask for a new one after the first sign in
  default_password TINYINT(1)   NOT NULL DEFAULT 0,
  -- this last_login is the time of the last successful sign in, empty if the person never signed in
  last_login       DATETIME     NULL,
  -- this created_at is when the account was created, the database fills it in by itself
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- this makes sure two people can never have the same username
  UNIQUE KEY uq_users_username (username),
  -- this makes sure two people can never have the same email
  UNIQUE KEY uq_users_email (email),
  -- this index makes it fast to list the people of one shop
  KEY idx_users_shop (shop_id),
  -- this foreign key blocks a user from pointing to a shop that does not exist
  CONSTRAINT fk_users_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is shop_prices, it came from the firestore document shops/{shopid}/settings/prices
-- this has one row per shop and a row exists once the owner has saved prices
-- this looks like the older fixed price table, the shop_services and shop_detergents tables at the bottom let the owner make their own services and prices, i-check ko pa sa php kung ginagamit pa ito
CREATE TABLE IF NOT EXISTS shop_prices (
  -- this shop_id is also the primary key, so a shop can have only one row here
  shop_id        VARCHAR(64) NOT NULL PRIMARY KEY,
  -- this wash is the price of a wash only service in pesos
  wash           INT UNSIGNED NOT NULL,
  -- this dry is the price of a dry only service in pesos
  dry            INT UNSIGNED NOT NULL,
  -- this both_price is the price of wash and dry together in pesos
  both_price     INT UNSIGNED NOT NULL,
  -- this shop_detergent is the extra price when the shop supplies the detergent
  shop_detergent INT UNSIGNED NOT NULL,
  -- this foreign key blocks a price row from pointing to a shop that does not exist
  CONSTRAINT fk_prices_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is shop_branding, it came from the firestore document shops/{shopid}/branding/published
-- this keeps the shop color that was published, one row per shop
CREATE TABLE IF NOT EXISTS shop_branding (
  -- this shop_id is also the primary key, so a shop has only one published color
  shop_id       VARCHAR(64) NOT NULL PRIMARY KEY,
  -- this primary_color is the shop color written as hex text like #0E7C86, always 7 characters with the # sign, the app only accepts colors that are dark enough for white text
  primary_color CHAR(7)     NOT NULL,
  -- this published_at is when the color was applied, the cooldown before the next color change is probably counted from this time, ako na bahala sa php nun
  published_at  DATETIME    NOT NULL,
  -- this foreign key blocks a color row from pointing to a shop that does not exist
  CONSTRAINT fk_branding_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is shop_counters, it came from the firestore document shops/{shopid}/meta/counters
-- this keeps the order numbers of each shop, one row per shop
CREATE TABLE IF NOT EXISTS shop_counters (
  -- this shop_id is also the primary key, so a shop has only one counter
  shop_id VARCHAR(64) NOT NULL PRIMARY KEY,
  -- this orders is the LAST order number already used, it starts at 1000 so the first order of a shop gets number 1001, every new order adds 1 to it
  orders  INT UNSIGNED NOT NULL DEFAULT 1000,
  -- this foreign key blocks a counter from pointing to a shop that does not exist
  CONSTRAINT fk_counters_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is orders, it came from the firestore collection shops/{shopid}/orders/{orderid}
-- this is the main table of the app, one row per laundry order
-- this the balance of an order is total minus amount_paid, there is no balance column
CREATE TABLE IF NOT EXISTS orders (
  -- this id is the internal number used in the page links like #/orders/12, it is not the order number that people see
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id says which shop owns the order
  shop_id           VARCHAR(64)  NOT NULL,
  -- this number is the order number that people see, like #1001, it is counted by shop_counters, it can be empty for an order that has no number yet and the screens then show New or pending number
  number            INT UNSIGNED NULL,
  -- this customer_name is copied into the order, so the order keeps the name that was typed at that time
  customer_name     VARCHAR(120) NOT NULL,
  -- this customer_phone is the phone as it was typed, like 0917-123-4567
  customer_phone    VARCHAR(40)  NOT NULL,
  -- this customer_key is the digits only version of the phone, it links the order to a row of the customers table
  customer_key      VARCHAR(40)  NOT NULL,
  -- this service is the code of a row in shop_services, the default is both
  service           VARCHAR(40)  NOT NULL DEFAULT 'both',
  -- this detergent is own (the customer brings it), none (the service does not use detergent) or the code of a row in shop_detergents
  detergent         VARCHAR(40)  NOT NULL DEFAULT 'own',
  -- this total is the price of the order in pesos, it is saved with the order so a later price change does not change old orders
  total             INT UNSIGNED NOT NULL DEFAULT 0,
  -- this amount_paid is how much was paid so far, a payment adds to it
  amount_paid       INT UNSIGNED NOT NULL DEFAULT 0,
  -- this fulfillment is delivery or pickup, the default is pickup
  fulfillment       ENUM('delivery','pickup') NOT NULL DEFAULT 'pickup',
  -- this address is the delivery address, it is empty for pickup
  address           VARCHAR(255) NOT NULL DEFAULT '',
  -- this scheduled_at is the date and time of the pickup or delivery, empty when no time was set
  scheduled_at      DATETIME     NULL,
  -- this status moves along received, washing, drying, ready and done, every change is also written to order_history
  status            ENUM('received','washing','drying','ready','done') NOT NULL DEFAULT 'received',
  -- this created_at is when the order was made
  created_at        DATETIME     NOT NULL,
  -- this created_by_name and created_by_role keep who made the order, they are copied as text so they stay even if the account changes later
  created_by_name   VARCHAR(120) NOT NULL DEFAULT '',
  created_by_role   VARCHAR(20)  NOT NULL DEFAULT '',
  -- this paid_at is the time of the last payment, empty when nothing was paid
  paid_at           DATETIME     NULL,
  -- this service_amount and detergent_amount are the part of the total that came from the service and from the detergent, saved at the time of the order, they can be empty for older orders
  service_amount    INT UNSIGNED NULL,
  detergent_amount  INT UNSIGNED NULL,
  -- this cancelled is 1 when the order was cancelled, cancelled orders are hidden from the lists and the reports but the row stays so the audit log can still point to it
  cancelled         TINYINT(1)   NOT NULL DEFAULT 0,
  -- this cancelled_at and cancelled_by say when and by whom the order was cancelled
  cancelled_at      DATETIME     NULL,
  cancelled_by      VARCHAR(120) NULL,
  -- this unpaid looks like a flag for orders that still have a balance, the Unpaid tab can use it through idx_orders_unpaid, ako na bahala sa php na i-update ito tuwing may bayad
  unpaid            TINYINT(1)   NOT NULL DEFAULT 0,
  -- this tracking_token is a random code for tracking the order, the claim slip shows its first 8 characters in capital letters, it can be empty for older orders
  tracking_token    VARCHAR(40)  NULL,
  -- this makes sure a shop never has two orders with the same number, orders without a number are allowed many times
  UNIQUE KEY uq_orders_number (shop_id, number),
  -- this index is for lists by date, like the Today tab and the reports
  KEY idx_orders_created (shop_id, created_at),
  -- this index finds every order of one customer for the history in the customers page
  KEY idx_orders_customer (shop_id, customer_key),
  -- this index is for lists by status
  KEY idx_orders_status (shop_id, status),
  -- this index is for the Unpaid tab
  KEY idx_orders_unpaid (shop_id, unpaid),
  -- this foreign key blocks an order from pointing to a shop that does not exist
  CONSTRAINT fk_orders_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is order_history, it came from the history array inside each firestore order
-- this has one row per status change, the timeline of the order details page is built from it
CREATE TABLE IF NOT EXISTS order_history (
  -- this id is the internal number of the row, the database counts it up by itself
  id       INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this order_id links the row to its order, when the order row is deleted its history is deleted too (ON DELETE CASCADE below)
  order_id INT UNSIGNED NOT NULL,
  -- this status is the new status that the order got, it uses the same five values as orders.status
  status   ENUM('received','washing','drying','ready','done') NOT NULL,
  -- this at is the time of the change
  at       DATETIME     NOT NULL,
  -- this by_name is who made the change, saved as text
  by_name  VARCHAR(120) NOT NULL DEFAULT '',
  -- this index finds the whole timeline of one order quickly
  KEY idx_history_order (order_id),
  -- this foreign key links the row to its order and removes the row together with the order
  CONSTRAINT fk_history_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- this is customers, it came from the firestore document shops/{shopid}/customers/{phonekey}
-- this has one row per customer of a shop, it is created after the first order of a phone number
-- this the primary key is shop_id plus customer_key, so the same phone can be a customer of two different shops
CREATE TABLE IF NOT EXISTS customers (
  -- this shop_id says which shop the customer belongs to
  shop_id       VARCHAR(64)  NOT NULL,
  -- this customer_key is the phone as digits only, it never changes, that is why the phone cannot be edited in the customers page
  customer_key  VARCHAR(40)  NOT NULL,
  -- this name is the customer name, the owner and the staff can edit it
  name          VARCHAR(120) NOT NULL,
  -- this phone is the phone as it was typed
  phone         VARCHAR(40)  NOT NULL,
  -- this address is the last known address, it is used to fill in the delivery address of a returning customer
  address       VARCHAR(255) NOT NULL DEFAULT '',
  -- this notes is a free text note about the customer, the staff can read it in the customer details
  notes         VARCHAR(1000) NOT NULL DEFAULT '',
  -- this order_count is how many orders this customer made, the delete message of the customers page uses it
  order_count   INT UNSIGNED NOT NULL DEFAULT 0,
  -- this last_order_at is the date of the last order, the customers page shows it as Last order
  last_order_at DATETIME     NULL,
  -- this one customer per shop and phone key
  PRIMARY KEY (shop_id, customer_key),
  -- this index is for sorting and listing the customers by their last order
  KEY idx_customers_last (shop_id, last_order_at),
  -- this foreign key blocks a customer from pointing to a shop that does not exist
  CONSTRAINT fk_customers_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is expenses, it came from the firestore collection shops/{shopid}/expenses/{id}
-- this has one row for every money spent by the shop, the Expenses page and the Net of the reports use it
CREATE TABLE IF NOT EXISTS expenses (
  -- this id is the internal number of the expense, the database counts it up by itself
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id says which shop spent the money
  shop_id      VARCHAR(64)  NOT NULL,
  -- this category is one of five fixed kinds: supplies, utilities, transport, wages or other, the default is other
  category     ENUM('supplies','utilities','transport','wages','other') NOT NULL DEFAULT 'other',
  -- this note is the optional description, 200 characters at most
  note         VARCHAR(200) NOT NULL DEFAULT '',
  -- this amount is in whole pesos and must be given
  amount       INT UNSIGNED NOT NULL,
  -- this expense_date is the day the money was paid, the Expenses page lists the expenses by this date
  expense_date DATETIME     NOT NULL,
  -- this created_by is who recorded the expense, saved as text
  created_by   VARCHAR(120) NOT NULL DEFAULT '',
  -- this index is for listing the expenses of one day or one range
  KEY idx_expenses_date (shop_id, expense_date),
  -- this foreign key blocks an expense from pointing to a shop that does not exist
  CONSTRAINT fk_expenses_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is audit_log, it came from the firestore collection shops/{shopid}/audit/{id}
-- this is the record of who did what, only the owner can read it on the Audit log page, the app only adds rows and never edits or deletes them
CREATE TABLE IF NOT EXISTS audit_log (
  -- this id is the internal number of the entry, it is BIGINT because this table grows the fastest
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id says which shop the entry belongs to
  shop_id      VARCHAR(64)  NOT NULL,
  -- this at is when it happened
  at           DATETIME     NOT NULL,
  -- this by_name and by_role say who did it, saved as text, a by_role of system is shown as Control panel
  by_name      VARCHAR(120) NOT NULL,
  by_role      VARCHAR(20)  NOT NULL,
  -- this action is the short name of what happened
  action       VARCHAR(80)  NOT NULL,
  -- this details is a short sentence with more information about the action
  details      VARCHAR(500) NOT NULL DEFAULT '',
  -- this order_id and order_number are filled only when the action is about an order, so the page can link to it, there is no foreign key on purpose so the log keeps its rows even if an order is ever removed
  order_id     INT UNSIGNED NULL,
  order_number INT UNSIGNED NULL,
  -- this index is for reading one day of the log
  KEY idx_audit_at (shop_id, at),
  -- this foreign key blocks an entry from pointing to a shop that does not exist
  CONSTRAINT fk_audit_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is login_attempts, it has no firestore collection written for it
-- this keeps the failed sign ins and it is used to slow down password guessing
CREATE TABLE IF NOT EXISTS login_attempts (
  -- this id is the internal number of the attempt, the database counts it up by itself
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this email is the text that was typed to sign in, it is named email but it may hold the username too, ako na bahala sa php dito
  email        VARCHAR(190) NOT NULL,
  -- this ip is the address of the browser, 45 characters are enough even for an ipv6 address
  ip           VARCHAR(45)  NOT NULL,
  -- this attempted_at is the time of the failed try, the php counts the recent ones to decide when to slow the person down
  attempted_at DATETIME     NOT NULL,
  -- this index counts the recent failed tries of one email or username
  KEY idx_attempts_email (email, attempted_at),
  -- this index counts the recent failed tries from one ip address
  KEY idx_attempts_ip (ip, attempted_at)
) ENGINE=InnoDB;

-- this is shop_services, the services a shop offers and their prices, the owner adds, edits and deletes them in settings
-- this a deleted service stays here with active set to 0, so old orders can still show its name
CREATE TABLE IF NOT EXISTS shop_services (
  -- this id is the internal number of the service, the settings page uses it for the row menu
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id says which shop offers the service
  shop_id        VARCHAR(64)  NOT NULL,
  -- this code is the short text saved in orders.service, it is unique inside one shop
  code           VARCHAR(40)  NOT NULL,
  -- this name is what people read, like Wash and dry, 60 characters at most
  name           VARCHAR(60)  NOT NULL,
  -- this price is in pesos
  price          INT UNSIGNED NOT NULL DEFAULT 0,
  -- this uses_detergent is 1 when the service needs detergent and 0 for services like dry only, then the order form disables the detergent menu and saves the detergent as none
  uses_detergent TINYINT(1)   NOT NULL DEFAULT 1,
  -- this sort_order decides the order in the lists, smaller numbers come first
  sort_order     INT          NOT NULL DEFAULT 0,
  -- this active is 1 for a service that can be chosen on new orders and 0 for a deleted one
  active         TINYINT(1)   NOT NULL DEFAULT 1,
  -- this makes sure a shop never has two services with the same code
  UNIQUE KEY uq_services_code (shop_id, code),
  -- this index lists the active services of one shop in their sort order
  KEY idx_services_shop (shop_id, active, sort_order),
  -- this foreign key blocks a service from pointing to a shop that does not exist
  CONSTRAINT fk_services_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;

-- this is shop_detergents, the detergent and soap choices with their extra price
-- this own detergent and not needed are built in and are not stored here
-- this is the last table of the schema, the app uses it to tell whether the services update was installed
CREATE TABLE IF NOT EXISTS shop_detergents (
  -- this id is the internal number of the detergent, the settings page uses it for the row menu
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  -- this shop_id says which shop supplies the detergent
  shop_id    VARCHAR(64)  NOT NULL,
  -- this code is the short text saved in orders.detergent, it is unique inside one shop
  code       VARCHAR(40)  NOT NULL,
  -- this name is what people read, like Ariel powder, 60 characters at most
  name       VARCHAR(60)  NOT NULL,
  -- this price is the extra price in pesos that is added to the service price, 0 means no extra charge
  price      INT UNSIGNED NOT NULL DEFAULT 0,
  -- this sort_order decides the order in the lists, smaller numbers come first
  sort_order INT          NOT NULL DEFAULT 0,
  -- this active is 1 for a detergent that can be chosen on new orders and 0 for a deleted one, deleted ones stay so old orders keep their name
  active     TINYINT(1)   NOT NULL DEFAULT 1,
  -- this makes sure a shop never has two detergents with the same code
  UNIQUE KEY uq_detergents_code (shop_id, code),
  -- this index lists the active detergents of one shop in their sort order
  KEY idx_detergents_shop (shop_id, active, sort_order),
  -- this foreign key blocks a detergent from pointing to a shop that does not exist
  CONSTRAINT fk_detergents_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
) ENGINE=InnoDB;
