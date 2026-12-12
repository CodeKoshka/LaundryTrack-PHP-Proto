<?php
declare(strict_types=1);

define('APP_ROOT', dirname(__DIR__));
$GLOBALS['CFG'] = require APP_ROOT . '/config.php';

function cfg(string $key, mixed $default = null): mixed
{
    return $GLOBALS['CFG'][$key] ?? $default;
}

date_default_timezone_set((string) cfg('timezone', 'Asia/Manila'));
error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');

/** an error that is safe to show to the person using the app. */
class ApiError extends RuntimeException
{
    public function __construct(string $message, public int $status = 400, public string $errCode = 'error')
    {
        parent::__construct($message);
    }
}

/* ---------------------------------------------------------------- database */

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $d = cfg('db');
    $name = (string) $d['name'];
    if (!preg_match('/^[A-Za-z0-9_]+$/', $name)) {
        throw new RuntimeException('The database name in config.php can only use letters, numbers and underscores.');
    }
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ];
    $dsn = static fn(bool $withName): string => sprintf(
        'mysql:host=%s;port=%d;%scharset=utf8mb4',
        $d['host'],
        $d['port'],
        $withName ? "dbname=$name;" : ''
    );

    try {
        $pdo = new PDO($dsn(true), $d['user'], $d['pass'], $options);
    } catch (PDOException $e) {
        // error 1049 means mysql is running but the database does not exist yet: create it.
        if ((int) $e->getCode() !== 1049 && !str_contains($e->getMessage(), '[1049]')) {
            throw $e;
        }
        try {
            $server = new PDO($dsn(false), $d['user'], $d['pass'], $options);
            $server->exec("CREATE DATABASE IF NOT EXISTS `$name` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        } catch (PDOException $create) {
            throw new RuntimeException("The database \"$name\" does not exist and could not be created automatically ({$create->getMessage()}). Create it in phpMyAdmin or check the MySQL user in config.php.");
        }
        $pdo = new PDO($dsn(true), $d['user'], $d['pass'], $options);
    }
    // keep now() and stored times in philippine time, the same as php.
    $pdo->exec("SET time_zone = '" . (new DateTime())->format('P') . "'");
    ensure_schema($pdo);
    return $pdo;
}

/**
 * makes sure the database has every table the app needs, so there is nothing to import by hand.
 * a new database gets everything from database/schema.sql. a database made by an older version
 * is upgraded in place and keeps its data.
 */
function ensure_schema(PDO $pdo): void
{
    $has = static fn(string $table): bool => $pdo->query("SHOW TABLES LIKE '$table'")->fetchColumn() !== false;
    // the username key is the last thing added by the account update, so its presence means every step is done.
    $hasUsernameKey = static fn(): bool => $pdo->query("SHOW INDEX FROM users WHERE Key_name = 'uq_users_username'")->fetchColumn() !== false;
    // login_attempts is the last table of the first version, shop_detergents the last one of the services update.
    if ($has('login_attempts') && $has('shop_detergents') && $hasUsernameKey()) {
        return;
    }
    // a lock keeps two first visits at the same moment from both installing.
    $pdo->query("SELECT GET_LOCK('laundrytrack_install', 15)")->fetchColumn();
    try {
        if (!$has('login_attempts')) {
            run_schema($pdo);
        }
        if (!$has('shop_detergents')) {
            upgrade_catalog($pdo);
        }
        if (!$hasUsernameKey()) {
            upgrade_accounts($pdo);
        }
    } finally {
        $pdo->query("SELECT RELEASE_LOCK('laundrytrack_install')")->fetchColumn();
    }
}

/** the names of the tables defined in database/schema.sql. used to wipe only the app's own tables. */
function schema_tables(): array
{
    $file = APP_ROOT . '/database/schema.sql';
    $sql = is_readable($file) ? (string) file_get_contents($file) : '';
    preg_match_all('/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?(\w+)/i', $sql, $m);
    return array_values(array_unique($m[1]));
}

/** runs database/schema.sql. with $only, runs just the create table statements of those tables. */
function run_schema(PDO $pdo, ?array $only = null): void
{
    $file = APP_ROOT . '/database/schema.sql';
    $sql = is_readable($file) ? (string) file_get_contents($file) : '';
    if ($sql === '') {
        throw new RuntimeException('database/schema.sql is missing, so the tables could not be created.');
    }
    $sql = (string) preg_replace('/(?:^|[ \t])--(?:[ \t].*)?$/m', '', $sql); // drop comments, whole lines and the end of lines, before splitting on semicolons
    foreach (explode(';', $sql) as $statement) {
        $statement = trim($statement);
        if ($statement === '' || preg_match('/^(CREATE\s+DATABASE|USE)\b/i', $statement)) {
            continue; // the database already exists and is selected
        }
        if ($only !== null && !(preg_match('/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?(\w+)/i', $statement, $m) && in_array($m[1], $only, true))) {
            continue;
        }
        $pdo->exec($statement);
    }
}

/**
 * upgrades accounts made before usernames existed. each person gets a username (the part of their old
 * login before the @) and keeps their password. an old login such as owner@laundrytrack.local was only
 * a username with the shop's fake domain added, so that email is dropped. real emails are kept.
 * every step is safe to repeat, and the unique key that marks the upgrade as done is added last.
 */
function upgrade_accounts(PDO $pdo): void
{
    $hasColumn = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'username'")->fetchColumn() > 0;
    $pdo->exec('ALTER TABLE users MODIFY email VARCHAR(190) NULL');
    if (!$hasColumn) {
        $pdo->exec('ALTER TABLE users ADD COLUMN username VARCHAR(30) NULL AFTER shop_id');
    }

    $fakeDomain = '@' . strtolower((string) cfg('login_domain', 'laundrytrack.local'));
    $taken = array_flip($pdo->query('SELECT username FROM users WHERE username IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN));
    $update = $pdo->prepare('UPDATE users SET username = ?, email = ? WHERE id = ?');
    foreach ($pdo->query('SELECT id, email FROM users WHERE username IS NULL ORDER BY id')->fetchAll() as $u) {
        $email = strtolower((string) $u['email']);
        $base = (string) preg_replace('/[^a-z0-9._-]+/', '', explode('@', $email)[0]);
        $base = substr($base, 0, 26);
        if (strlen($base) < 2) {
            $base = 'user' . $u['id'];
        }
        $username = $base;
        for ($n = 2; isset($taken[$username]); $n++) {
            $username = $base . $n;
        }
        $taken[$username] = true;
        $keep = ($email === '' || str_ends_with($email, $fakeDomain)) ? null : $email;
        $update->execute([$username, $keep, $u['id']]);
    }

    $pdo->exec('ALTER TABLE users MODIFY username VARCHAR(30) NOT NULL');
    $pdo->exec('ALTER TABLE users ADD UNIQUE KEY uq_users_username (username)');
}

/** stops with a plain message when a table is still missing, for example because database/schema.sql was not updated. */
function require_table(PDO $pdo, string $table): void
{
    if ($pdo->query("SHOW TABLES LIKE '$table'")->fetchColumn() === false) {
        throw new RuntimeException("The table $table could not be created. Copy the newest database/schema.sql into the database folder and reload.");
    }
}

/**
 * upgrades a database made before services and detergents could be edited. existing orders, prices
 * and customers are kept. every step is safe to repeat, so an interrupted upgrade finishes on the next visit.
 */
function upgrade_catalog(PDO $pdo): void
{
    $hasFlag = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shops' AND COLUMN_NAME = 'prices_set'")->fetchColumn() > 0;
    if (!$hasFlag) {
        $pdo->exec('ALTER TABLE shops ADD COLUMN prices_set TINYINT(1) NOT NULL DEFAULT 0');
        // shops that already saved their prices do not need the first-run prompt again.
        $pdo->exec('UPDATE shops s SET s.prices_set = 1 WHERE EXISTS (SELECT 1 FROM shop_prices p WHERE p.shop_id = s.id)');
    }
    // orders keep the code of their service and detergent, which is no longer limited to the three built-in ones.
    $pdo->exec("ALTER TABLE orders MODIFY service VARCHAR(40) NOT NULL DEFAULT 'both', MODIFY detergent VARCHAR(40) NOT NULL DEFAULT 'own'");

    run_schema($pdo, ['shop_services']);
    require_table($pdo, 'shop_services');
    $seeds = [['wash', 'Wash', 'p.wash', 120, 1, 1], ['dry', 'Dry', 'p.dry', 120, 0, 2], ['both', 'Wash and dry', 'p.both_price', 180, 1, 3]];
    foreach ($seeds as [$code, $name, $column, $fallback, $uses, $order]) {
        $pdo->exec("INSERT IGNORE INTO shop_services (shop_id, code, name, price, uses_detergent, sort_order)
                    SELECT s.id, '$code', '$name', COALESCE($column, $fallback), $uses, $order FROM shops s LEFT JOIN shop_prices p ON p.shop_id = s.id");
    }

    run_schema($pdo, ['shop_detergents']);
    require_table($pdo, 'shop_detergents');
    $pdo->exec("INSERT IGNORE INTO shop_detergents (shop_id, code, name, price, sort_order)
                SELECT s.id, 'shop', 'Shop detergent', COALESCE(p.shop_detergent, 30), 1 FROM shops s LEFT JOIN shop_prices p ON p.shop_id = s.id");
}

function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

function row(string $sql, array $params = []): ?array
{
    $r = q($sql, $params)->fetch();
    return $r === false ? null : $r;
}

function rows(string $sql, array $params = []): array
{
    return q($sql, $params)->fetchAll();
}

function val(string $sql, array $params = []): mixed
{
    $r = q($sql, $params)->fetchColumn();
    return $r === false ? null : $r;
}

function tx(callable $fn): mixed
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/* ----------------------------------------------------------------- session */

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}

/** the app's own folder, so the session cookie is not shared with other xampp projects. */
function cookie_path(): string
{
    $dir = str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/'));
    return ($dir === '/' || $dir === '.' || $dir === '') ? '/' : rtrim($dir, '/') . '/';
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $path = APP_ROOT . '/storage/sessions';
    if (!is_dir($path)) {
        @mkdir($path, 0775, true);
    }
    if (is_dir($path) && is_writable($path)) {
        session_save_path($path);
    }
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.gc_maxlifetime', (string) (30 * 86400));
    session_name('LTSESSID');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => cookie_path(),
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => is_https(),
    ]);
    session_start();
}

function csrf_token(): string
{
    start_session();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function csrf_check(): void
{
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($sent) || empty($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $sent)) {
        throw new ApiError('Your page has expired. Reload it and try again.', 403, 'csrf');
    }
}

function client_ip(): string
{
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'), 0, 45);
}

/* ---------------------------------------------------------------- requests */

function input(): array
{
    static $data = null;
    if ($data !== null) {
        return $data;
    }
    $raw = file_get_contents('php://input');
    $decoded = json_decode($raw === false || $raw === '' ? '[]' : $raw, true);
    if (!is_array($decoded)) {
        throw new ApiError('The request could not be read.', 400);
    }
    return $data = $decoded;
}

function json_out(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function str_len(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
}

/** shortens text to a number of characters without cutting a multi-byte character in half. */
function cut(string $s, int $max): string
{
    return preg_match('/^.{0,' . $max . '}/su', $s, $m) ? $m[0] : substr($s, 0, $max);
}

function in_str(array $a, string $key, int $max = 255, bool $required = false, string $label = ''): string
{
    $v = $a[$key] ?? '';
    $v = (is_string($v) || is_numeric($v)) ? trim(str_replace("\0", '', (string) $v)) : '';
    $label = $label !== '' ? $label : ucfirst($key);
    if ($required && $v === '') {
        throw new ApiError("$label is required.", 422);
    }
    if (str_len($v) > $max) {
        throw new ApiError("$label is too long (up to $max characters).", 422);
    }
    return $v;
}

function in_int(array $a, string $key, int $min, int $max, ?int $default = null, string $label = ''): int
{
    $v = $a[$key] ?? null;
    $label = $label !== '' ? $label : ucfirst($key);
    if ($v === null || $v === '') {
        if ($default !== null) {
            return $default;
        }
        throw new ApiError("$label is required.", 422);
    }
    if (is_string($v) && preg_match('/^-?\d+$/', $v)) {
        $v = (int) $v;
    }
    if (is_float($v) && floor($v) === $v) {
        $v = (int) $v;
    }
    if (!is_int($v) || $v < $min || $v > $max) {
        throw new ApiError("$label must be a whole number from $min to $max.", 422);
    }
    return $v;
}

function in_enum(array $a, string $key, array $allowed, ?string $default = null): string
{
    $v = $a[$key] ?? $default;
    if (!is_string($v) || !in_array($v, $allowed, true)) {
        throw new ApiError('Choose a valid ' . $key . '.', 422);
    }
    return $v;
}

function valid_date(string $s): bool
{
    $d = DateTime::createFromFormat('!Y-m-d', $s);
    return $d !== false && $d->format('Y-m-d') === $s;
}

function in_date(array $a, string $key, ?string $default = null): string
{
    $v = $a[$key] ?? $default;
    if (!is_string($v) || !valid_date($v)) {
        throw new ApiError('Choose a valid date.', 422);
    }
    return $v;
}

/** accepts "yyyy-mm-dd hh:mm" or "yyyy-mm-ddthh:mm" and returns "yyyy-mm-dd hh:mm:00". */
function in_datetime(mixed $v): ?string
{
    if ($v === null || $v === '') {
        return null;
    }
    if (!is_string($v) || !preg_match('/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/', $v, $m) || !valid_date($m[1])
        || (int) $m[2] > 23 || (int) $m[3] > 59 || (int) substr($m[1], 0, 4) < 2000 || (int) substr($m[1], 0, 4) > 2100) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    return "{$m[1]} {$m[2]}:{$m[3]}:00";
}

/** reads a full timestamp such as "2026-12-05t21:40:25+08:00" and returns it in philippine time. */
function in_iso(mixed $v): string
{
    try {
        $d = new DateTime(is_string($v) ? $v : '');
    } catch (Exception) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    $d->setTimezone(new DateTimeZone(date_default_timezone_get()));
    if ((int) $d->format('Y') < 2000 || (int) $d->format('Y') > 2100) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    return $d->format('Y-m-d H:i:s');
}

/* ------------------------------------------------------------------- dates */

function now_s(): string
{
    return date('Y-m-d H:i:s');
}

function today_s(): string
{
    return date('Y-m-d');
}

function iso(?string $s): ?string
{
    return ($s === null || $s === '') ? null : (new DateTime($s))->format('c');
}

function add_days(string $ymd, int $n): string
{
    return (new DateTime($ymd))->modify(($n >= 0 ? '+' : '') . $n . ' days')->format('Y-m-d');
}

function phone_key(string $phone): string
{
    return (string) preg_replace('/\D/', '', $phone);
}

/** a philippine mobile number as "09xx-xxx-yyyy", or null when it is not one. a +63 or 63 start is read as 0. */
function ph_mobile(string $phone): ?string
{
    if (!preg_match('/^[\d\s\-+()]+$/', $phone)) {
        return null;
    }
    $d = phone_key($phone);
    if (strlen($d) === 12 && str_starts_with($d, '639')) {
        $d = '0' . substr($d, 2);
    }
    if (!preg_match('/^09\d{9}$/', $d)) {
        return null;
    }
    return substr($d, 0, 4) . '-' . substr($d, 4, 3) . '-' . substr($d, 7);
}

function initials(string $name): string
{
    $parts = preg_split('/\s+/', trim($name)) ?: [''];
    $first = $parts[0] ?? '';
    $s = $first === '' ? '?' : strtoupper(substr($first, 0, 1)) . (count($parts) > 1 ? strtoupper(substr(end($parts), 0, 1)) : '');
    return $s;
}

/* ------------------------------------------------------------------ labels */

const SERVICES = ['wash' => 'Wash', 'dry' => 'Dry', 'both' => 'Wash and dry'];
const DETERGENTS = ['own' => 'Own detergent', 'shop' => 'Shop detergent', 'none' => 'Not needed'];
const STATUSES = ['received' => 'Received', 'washing' => 'Washing', 'drying' => 'Drying', 'ready' => 'Ready', 'done' => 'Done'];
const ROLES = ['owner' => 'Owner', 'staff' => 'Staff', 'rider' => 'Rider', 'customer' => 'Customer', 'disabled' => 'Disabled'];
const EXPENSE_CATEGORIES = ['supplies' => 'Supplies', 'utilities' => 'Utilities', 'transport' => 'Transport', 'wages' => 'Wages', 'other' => 'Other'];

/* ------------------------------------------------------------------- audit */

/** writes an audit entry. entries can be added but never edited or deleted from the app. */
function log_audit(array $ctx, string $action, string $details, ?int $orderId = null, ?int $number = null): void
{
    q(
        'INSERT INTO audit_log (shop_id, at, by_name, by_role, action, details, order_id, order_number) VALUES (?,?,?,?,?,?,?,?)',
        [$ctx['user']['shop_id'], now_s(), $ctx['user']['name'], $ctx['user']['role'], $action, cut($details, 500), $orderId, $number]
    );
}

/* ------------------------------------------------------------ page headers */

/** security headers for the html pages (login, app, print view). */
function send_page_headers(): void
{
    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');
    header("Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    header('Cache-Control: no-store');
}

function e(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
