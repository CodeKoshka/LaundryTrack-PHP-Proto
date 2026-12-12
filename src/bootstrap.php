<?php
declare(strict_types=1);

//this is the core file of the php side, and every page and every api action loads it first.
//this has the config loader, the database connection and the automatic table setup and upgrade.
//this also has the small query helpers, the session and csrf functions, the input checkers, the date helpers and the label tables.
//this is ayos na yung php part, ako na bahala sa js na gumamit ng mga error code (csrf, blocked, auth) galing dito.

//this is the project folder (one level above this file), used to build the paths of the config, storage and database folders.
define('APP_ROOT', dirname(__DIR__));
//this loads config.php (database login, timezone, login domain) once and keeps it in a global, so cfg() can read it anywhere.
$GLOBALS['CFG'] = require APP_ROOT . '/config.php';

//this reads one value from config.php by its key, and gives the default when the key is not there. mixed means any type is allowed.
function cfg(string $key, mixed $default = null): mixed
{
    return $GLOBALS['CFG'][$key] ?? $default;
}

//this sets php to philippine time (or the timezone in config.php), so date() and strtotime() use the same time as the shop.
date_default_timezone_set((string) cfg('timezone', 'Asia/Manila'));
//this reports every kind of php problem, but display_errors is off so the person never sees a raw error message,
//this is why log_errors writes them to the php error log instead.
error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');

/**
 * this is the error type that is safe to show to the person using the app. its message goes to the js side as the error text.
 * status is the http status code (400 by default), and errcode is a short word that js can check, like bad_username or blocked.
 */
class ApiError extends RuntimeException
{
    //this uses constructor promotion, so status and errcode become public properties without extra code, and the message goes to the normal exception.
    public function __construct(string $message, public int $status = 400, public string $errCode = 'error')
    {
        parent::__construct($message);
    }
}

/* ---------------------------------------------------------------- database */

//this gives the one database connection of the request. it is created the first time and reused after that.
//this also creates the database when it does not exist yet, and makes sure the tables are installed or upgraded.
function db(): PDO
{
    //this static variable remembers the connection between calls, so the database is opened only once per request.
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    //this is the db settings from config.php (host, port, user, pass and name).
    $d = cfg('db');
    $name = (string) $d['name'];
    //this only allows letters, numbers and underscores in the database name, because the name is put inside a create database command later.
    if (!preg_match('/^[A-Za-z0-9_]+$/', $name)) {
        throw new RuntimeException('The database name in config.php can only use letters, numbers and underscores.');
    }
    //this sets how pdo behaves: throw exceptions on errors, return rows as associative arrays, and use real prepared statements (not emulated), which is safer against sql injection.
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ];
    //this builds the connection text (dsn). with the name it connects to the database, without the name it connects only to the server, which is needed to create the database.
    //this also uses utf8mb4, so every character can be saved, including emoji.
    $dsn = static fn(bool $withName): string => sprintf(
        'mysql:host=%s;port=%d;%scharset=utf8mb4',
        $d['host'],
        $d['port'],
        $withName ? "dbname=$name;" : ''
    );

    //this first tries to connect to the database directly.
    try {
        $pdo = new PDO($dsn(true), $d['user'], $d['pass'], $options);
    } catch (PDOException $e) {
        //this error 1049 means mysql is running but the database does not exist yet, so it is created below. any other error is thrown again.
        if ((int) $e->getCode() !== 1049 && !str_contains($e->getMessage(), '[1049]')) {
            throw $e;
        }
        //this connects to the server without a database name, then creates the database with utf8mb4.
        try {
            $server = new PDO($dsn(false), $d['user'], $d['pass'], $options);
            $server->exec("CREATE DATABASE IF NOT EXISTS `$name` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        } catch (PDOException $create) {
          //this message tells the person to create the database in phpmyadmin or check the mysql user in config.php.
            throw new RuntimeException("The database \"$name\" does not exist and could not be created automatically ({$create->getMessage()}). Create it in phpMyAdmin or check the MySQL user in config.php.");
        }
        //this connects again, now that the database exists.
        $pdo = new PDO($dsn(true), $d['user'], $d['pass'], $options);
    }
    //this keeps now() in mysql and the stored times in philippine time, the same as php, by giving mysql the same utc offset.
    $pdo->exec("SET time_zone = '" . (new DateTime())->format('P') . "'");
    //this installs or upgrades the tables when needed. it returns right away when everything is already there, so it is cheap on every request.
    ensure_schema($pdo);
    return $pdo;
}

/**
 * this makes sure the database has every table the app needs, so there is nothing to import by hand.
 * a new database gets everything from database/schema.sql. a database made by an older version
 * is upgraded in place and keeps its data. it runs on every connection, but returns at once when nothing is missing.
 * the upgrade steps are checked one by one, so a database from any older version reaches the newest shape.
 */
function ensure_schema(PDO $pdo): void
{
    //this checks if a table exists. the table name goes straight in the query, so it must only be used with names written in this file, never with typed text.
    $has = static fn(string $table): bool => $pdo->query("SHOW TABLES LIKE '$table'")->fetchColumn() !== false;
    //this checks the unique key on usernames, which is the last thing added by the account update, so its presence means every step is done.
    $hasUsernameKey = static fn(): bool => $pdo->query("SHOW INDEX FROM users WHERE Key_name = 'uq_users_username'")->fetchColumn() !== false;
    //this is the quick check: login_attempts is the last table of the first version and shop_detergents is the last one of the services update.
    //this means when both exist and the username key exists, nothing is missing and the function returns.
    if ($has('login_attempts') && $has('shop_detergents') && $hasUsernameKey()) {
        return;
    }
    //this takes a mysql lock (it waits up to 15 seconds), so two first visits at the same moment cannot both install the tables.
    $pdo->query("SELECT GET_LOCK('laundrytrack_install', 15)")->fetchColumn();
    try {
        //this is a database without the first version tables, so it gets the whole schema.sql.
        if (!$has('login_attempts')) {
            run_schema($pdo);
        }
        //this adds the editable services and detergents (the services update) and keeps the old orders and prices.
        if (!$has('shop_detergents')) {
            upgrade_catalog($pdo);
        }
        //this adds usernames to the accounts (the account update).
        if (!$hasUsernameKey()) {
            upgrade_accounts($pdo);
        }
    } finally {
      //this always releases the lock, even when an upgrade step failed, so the next visit can try again.
        $pdo->query("SELECT RELEASE_LOCK('laundrytrack_install')")->fetchColumn();
    }
}

/**
 * this reads the names of the tables defined in database/schema.sql. it is used to wipe only the app's own tables.
 * it looks for every create table if not exists statement and gives each name once. an empty list means the file is missing.
 */
function schema_tables(): array
{
    //this is the schema file inside the database folder of the project, and it is read as an empty text when it cannot be read.
    $file = APP_ROOT . '/database/schema.sql';
    $sql = is_readable($file) ? (string) file_get_contents($file) : '';
    //this finds every table name after create table if not exists, with or without backticks. array_unique removes repeats and array_values makes the list start at 0 again.
    preg_match_all('/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?(\w+)/i', $sql, $m);
    return array_values(array_unique($m[1]));
}

/**
 * this runs database/schema.sql. with only, it runs just the create table statements of those tables (the upgrade steps use this).
 * the file is cut into statements at every semicolon and each statement is run one by one.
 */
function run_schema(PDO $pdo, ?array $only = null): void
{
    $file = APP_ROOT . '/database/schema.sql';
    $sql = is_readable($file) ? (string) file_get_contents($file) : '';
    //this stops with a clear message when the schema file is missing or empty.
    if ($sql === '') {
        throw new RuntimeException('database/schema.sql is missing, so the tables could not be created.');
    }
    //this removes the -- comments (whole lines and the end of lines) before the file is split on semicolons, so a semicolon inside a comment cannot cut a statement.
    $sql = (string) preg_replace('/(?:^|[ \t])--(?:[ \t].*)?$/m', '', $sql);
    //this splits on semicolons, so schema.sql must not have a semicolon inside a text value.
    foreach (explode(';', $sql) as $statement) {
        $statement = trim($statement);
        //this skips empty pieces, and the create database and use statements, because the database already exists and is selected.
        if ($statement === '' || preg_match('/^(CREATE\s+DATABASE|USE)\b/i', $statement)) {
            continue;
        }
        //this skips every statement that is not a create table for one of the wanted tables, when only is given.
        if ($only !== null && !(preg_match('/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?(\w+)/i', $statement, $m) && in_array($m[1], $only, true))) {
            continue;
        }
        //this runs the statement. an error here is thrown as an exception (the pdo error mode).
        $pdo->exec($statement);
    }
}

/**
 * this upgrades accounts made before usernames existed. each person gets a username (the part of their old
 * login before the @) and keeps their password. an old login such as owner@laundrytrack.local was only
 * a username with the shop's fake domain added, so that email is dropped. real emails are kept.
 * every step is safe to repeat, and the unique key that marks the upgrade as done is added last,
 * so an upgrade that stopped halfway simply continues on the next visit.
 */
function upgrade_accounts(PDO $pdo): void
{
    //this checks if the username column already exists (information_schema lists the columns of the current database), so the upgrade can be repeated.
    $hasColumn = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'username'")->fetchColumn() > 0;
    //this lets the email be empty (null), because an account can have only a username now.
    $pdo->exec('ALTER TABLE users MODIFY email VARCHAR(190) NULL');
    //this adds the username column only when it is not there yet. it starts as null so the old rows can be filled in below.
    if (!$hasColumn) {
        $pdo->exec('ALTER TABLE users ADD COLUMN username VARCHAR(30) NULL AFTER shop_id');
    }

    //this is the old fake domain ending, like @laundrytrack.local, read from config.
    $fakeDomain = '@' . strtolower((string) cfg('login_domain', 'laundrytrack.local'));
    //this is a lookup list of usernames already used, with the names as keys so isset() is fast. it also grows while the loop runs.
    $taken = array_flip($pdo->query('SELECT username FROM users WHERE username IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN));
    //this prepared statement is made once and reused for every account.
    $update = $pdo->prepare('UPDATE users SET username = ?, email = ? WHERE id = ?');
    //this goes through only the accounts that still have no username, in id order, so the result is the same every time.
    foreach ($pdo->query('SELECT id, email FROM users WHERE username IS NULL ORDER BY id')->fetchAll() as $u) {
        //this makes the old email lowercase (an empty text when it was null).
        $email = strtolower((string) $u['email']);
        //this takes the part before the @ and removes every character that a username does not allow.
        $base = (string) preg_replace('/[^a-z0-9._-]+/', '', explode('@', $email)[0]);
        //this keeps at most 26 characters, which leaves room to add a number at the end and still stay under the limit of 30.
        $base = substr($base, 0, 26);
        //this gives a fallback name like user7 when nothing usable is left (a username needs at least 2 characters).
        if (strlen($base) < 2) {
            $base = 'user' . $u['id'];
        }
        //this makes the username unique: when the name is taken, a number is added (name2, name3 and so on) until a free one is found.
        $username = $base;
        for ($n = 2; isset($taken[$username]); $n++) {
            $username = $base . $n;
        }
        //this marks the chosen username as used, so the next account cannot take it.
        $taken[$username] = true;
        //this keeps a real email, but drops an empty one or one that only had the fake shop domain.
        $keep = ($email === '' || str_ends_with($email, $fakeDomain)) ? null : $email;
        //this saves the username and the email for this account.
        $update->execute([$username, $keep, $u['id']]);
    }

    //this makes the username required now that every account has one.
    $pdo->exec('ALTER TABLE users MODIFY username VARCHAR(30) NOT NULL');
    //this adds the unique key last. ensure_schema() reads this key to know that the whole upgrade is done.
    $pdo->exec('ALTER TABLE users ADD UNIQUE KEY uq_users_username (username)');
}

/**
 * this stops with a plain message when a table is still missing, for example because database/schema.sql was not updated.
 * it is used right after an upgrade step that should have created the table, so the problem is clear and not a confusing sql error later.
 */
function require_table(PDO $pdo, string $table): void
{
    //this asks mysql for the table. fetchcolumn gives false when there is no row, which means the table does not exist.
    if ($pdo->query("SHOW TABLES LIKE '$table'")->fetchColumn() === false) {
        throw new RuntimeException("The table $table could not be created. Copy the newest database/schema.sql into the database folder and reload.");
    }
}

/**
 * this upgrades a database made before services and detergents could be edited. existing orders, prices
 * and customers are kept. every step is safe to repeat, so an interrupted upgrade finishes on the next visit.
 * the old fixed prices (wash, dry, both and the shop detergent) become rows of the new shop_services and shop_detergents tables.
 */
function upgrade_catalog(PDO $pdo): void
{
    //this checks if the prices_set column exists in shops (it says if the owner already saved prices).
    $hasFlag = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shops' AND COLUMN_NAME = 'prices_set'")->fetchColumn() > 0;
    if (!$hasFlag) {
        //this adds the flag, off by default.
        $pdo->exec('ALTER TABLE shops ADD COLUMN prices_set TINYINT(1) NOT NULL DEFAULT 0');
        //this makes shops that already saved their prices count as set, so they do not see the first run prompt again.
        $pdo->exec('UPDATE shops s SET s.prices_set = 1 WHERE EXISTS (SELECT 1 FROM shop_prices p WHERE p.shop_id = s.id)');
    }
    //this lets orders keep the code of their service and detergent, which is no longer limited to the three built-in ones (the columns become longer text).
    $pdo->exec("ALTER TABLE orders MODIFY service VARCHAR(40) NOT NULL DEFAULT 'both', MODIFY detergent VARCHAR(40) NOT NULL DEFAULT 'own'");

    //this creates only the shop_services table from schema.sql, and then checks that it really exists.
    run_schema($pdo, ['shop_services']);
    require_table($pdo, 'shop_services');
    //this is the starting list of services: code, name, the old price column, a fallback price, if it uses a detergent (1 or 0) and the sort order.
    $seeds = [['wash', 'Wash', 'p.wash', 120, 1, 1], ['dry', 'Dry', 'p.dry', 120, 0, 2], ['both', 'Wash and dry', 'p.both_price', 180, 1, 3]];
    //this copies the old fixed prices into the new table for every shop. insert ignore skips rows that already exist, so repeating the step is safe.
    //this also uses coalesce, which takes the old price or the fallback price when the shop has none.
    foreach ($seeds as [$code, $name, $column, $fallback, $uses, $order]) {
        $pdo->exec("INSERT IGNORE INTO shop_services (shop_id, code, name, price, uses_detergent, sort_order)
                    SELECT s.id, '$code', '$name', COALESCE($column, $fallback), $uses, $order FROM shops s LEFT JOIN shop_prices p ON p.shop_id = s.id");
    }

    //this does the same for detergents: create only the shop_detergents table, check it, then copy the old shop detergent price (30 when there is none).
    run_schema($pdo, ['shop_detergents']);
    require_table($pdo, 'shop_detergents');
    $pdo->exec("INSERT IGNORE INTO shop_detergents (shop_id, code, name, price, sort_order)
                SELECT s.id, 'shop', 'Shop detergent', COALESCE(p.shop_detergent, 30), 1 FROM shops s LEFT JOIN shop_prices p ON p.shop_id = s.id");
}

//this runs a query with parameters. the question marks in the sql are filled safely by pdo, so typed text can never change the sql (this stops sql injection).
//this returns the statement, so the caller can fetch from it.
function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

//this gives the first row as an array, or null when there is no row.
function row(string $sql, array $params = []): ?array
{
    $r = q($sql, $params)->fetch();
    return $r === false ? null : $r;
}

//this gives every row as a list of arrays (an empty list when there is none).
function rows(string $sql, array $params = []): array
{
    return q($sql, $params)->fetchAll();
}

//this gives the first column of the first row (like a count), or null when there is no row.
function val(string $sql, array $params = []): mixed
{
    $r = q($sql, $params)->fetchColumn();
    return $r === false ? null : $r;
}

//this runs the given function inside a database transaction, so its changes are saved together at the end (commit).
//this also undoes every change (rollback) and throws the error again when anything fails, so the data is never left half saved.
function tx(callable $fn): mixed
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        //this checks first, because some sql commands end the transaction by themselves and a rollback would then fail.
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/* ----------------------------------------------------------------- session */

//this tells if the page was opened over https. the second check covers a proxy that sends the protocol in a header. it decides if the session cookie gets the secure flag.
function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}

/**
 * this gives the app's own folder as the cookie path (like /laundrytrack/), so the session cookie is not shared with other xampp projects.
 * it is made from the folder of the running script, and it falls back to / when the script is in the web root.
 */
function cookie_path(): string
{
    //this turns windows backslashes into slashes and takes the folder of the current script.
    $dir = str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/'));
    //this makes the path always end with a slash, and uses just / when there is no folder.
    return ($dir === '/' || $dir === '.' || $dir === '') ? '/' : rtrim($dir, '/') . '/';
}

//this starts the php session once (it does nothing when it is already running). the settings below make the session safer.
function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    //this keeps the session files in the storage folder of the project, instead of the shared temp folder of xampp.
    $path = APP_ROOT . '/storage/sessions';
    //this creates the folder when it is missing. the at sign hides the warning, and the check below uses the folder only when it is really writable.
    if (!is_dir($path)) {
        @mkdir($path, 0775, true);
    }
    if (is_dir($path) && is_writable($path)) {
        session_save_path($path);
    }
    //this strict mode refuses a session id that the server did not create, and use_only_cookies stops the id from being passed in the url.
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    //this lets session files live for up to 30 days, which matches the keep me signed in cookie.
    ini_set('session.gc_maxlifetime', (string) (30 * 86400));
    //this uses its own cookie name (ltsessid), so it does not clash with other projects on the same localhost.
    session_name('LTSESSID');
    //this lifetime of 0 makes a normal session cookie (it ends when the browser closes). httponly hides it from js, samesite lax blocks most cross site sends,
    //this makes secure only on for https, and start_user_session() in auth.php extends the cookie when remember is checked.
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => cookie_path(),
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => is_https(),
    ]);
    session_start();
}

//this gives the csrf token of the session and creates one when there is none yet. the token is a random 64 character text,
//this token is sent back by js in the x-csrf-token header of every post.
function csrf_token(): string
{
    start_session();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

//this checks that a post request carries the same csrf token as the session, which proves the request came from our own page and not from another site.
//this throws 403 with the code csrf when it is missing or different, and the message asks the person to reload the page.
function csrf_check(): void
{
    //this reads the token that js sent in the x-csrf-token header.
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    //this uses hash_equals to compare in constant time, so the comparison cannot leak information by how long it takes.
    if (!is_string($sent) || empty($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $sent)) {
        throw new ApiError('Your page has expired. Reload it and try again.', 403, 'csrf');
    }
}

//this gives the ip address of the visitor, limited to 45 characters (the longest an ipv6 address can be), or 0.0.0.0 when it is unknown.
function client_ip(): string
{
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'), 0, 45);
}

/* ---------------------------------------------------------------- requests */

//this reads the json body of the request once and returns it as an array. the static variable keeps the result, so calling it again is free.
//this also stops with 400 when the body is not valid json, so the actions can trust that they always get an array.
function input(): array
{
    static $data = null;
    if ($data !== null) {
        return $data;
    }
    //this reads the raw body that the browser sent.
    $raw = file_get_contents('php://input');
    //this decodes the json, and an empty body counts as an empty list.
    $decoded = json_decode($raw === false || $raw === '' ? '[]' : $raw, true);
    //this rejects bodies that are valid json but not an object or list (like a plain number or text).
    if (!is_array($decoded)) {
        throw new ApiError('The request could not be read.', 400);
    }
    //this saves the result in the static variable and returns it at the same time.
    return $data = $decoded;
}

//this sends the answer as json with the given http status and ends the request (the never return type means it does not come back).
//this keeps unicode characters and slashes readable, and replaces bad utf-8 text instead of failing.
function json_out(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

//this counts the characters of a text. it uses mb_strlen when it is installed, so a letter with an accent counts as one, and strlen otherwise.
function str_len(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
}

/**
 * this shortens text to a number of characters without cutting a multi-byte character in half.
 * the regular expression takes up to max characters (the u flag reads utf-8), and plain substr is only the fallback when it fails.
 */
function cut(string $s, int $max): string
{
    return preg_match('/^.{0,' . $max . '}/su', $s, $m) ? $m[0] : substr($s, 0, $max);
}

//this reads one text value from the input array and cleans it: only text or numbers are accepted, null bytes are removed, and spaces around it are trimmed.
//this throws 422 when a required value is empty or when it is longer than max characters. label is the name used in the message (the key with a capital first letter by default).
function in_str(array $a, string $key, int $max = 255, bool $required = false, string $label = ''): string
{
    $v = $a[$key] ?? '';
    //this ignores arrays and other types (they become an empty text), and removes null bytes.
    $v = (is_string($v) || is_numeric($v)) ? trim(str_replace("\0", '', (string) $v)) : '';
    //this builds the field name used in the error messages.
    $label = $label !== '' ? $label : ucfirst($key);
    //this is the required rule.
    if ($required && $v === '') {
        throw new ApiError("$label is required.", 422);
    }
    //this is the length rule, counted in characters and not bytes.
    if (str_len($v) > $max) {
        throw new ApiError("$label is too long (up to $max characters).", 422);
    }
    return $v;
}

//this reads a whole number from the input array and checks it is between min and max. a missing value gives the default, or a 422 error when there is no default.
//this accepts numbers sent as text (like "5") and whole floats (like 5.0), but not text with letters or decimals.
function in_int(array $a, string $key, int $min, int $max, ?int $default = null, string $label = ''): int
{
    $v = $a[$key] ?? null;
    $label = $label !== '' ? $label : ucfirst($key);
    //this means no value was sent, so the default is used when there is one.
    if ($v === null || $v === '') {
        if ($default !== null) {
            return $default;
        }
        throw new ApiError("$label is required.", 422);
    }
    //this converts digit text (with an optional minus) to a number.
    if (is_string($v) && preg_match('/^-?\d+$/', $v)) {
        $v = (int) $v;
    }
    //this converts a float like 5.0 to 5, but a float with decimals stays and fails below.
    if (is_float($v) && floor($v) === $v) {
        $v = (int) $v;
    }
    //this is the range rule. anything that is still not an integer, or is outside min and max, is rejected.
    if (!is_int($v) || $v < $min || $v > $max) {
        throw new ApiError("$label must be a whole number from $min to $max.", 422);
    }
    return $v;
}

//this reads a text value that must be one of the allowed values (like a status or a role). it uses the default when nothing was sent, and throws 422 for anything else.
//this also passes true to in_array, so the type is compared too.
function in_enum(array $a, string $key, array $allowed, ?string $default = null): string
{
    $v = $a[$key] ?? $default;
    if (!is_string($v) || !in_array($v, $allowed, true)) {
        throw new ApiError('Choose a valid ' . $key . '.', 422);
    }
    return $v;
}

//this checks a yyyy-mm-dd text is a real date. the ! in the format resets the time part, and comparing the formatted result with the original rejects dates like 2026-02-31 that php would otherwise move to march.
function valid_date(string $s): bool
{
    $d = DateTime::createFromFormat('!Y-m-d', $s);
    return $d !== false && $d->format('Y-m-d') === $s;
}

//this reads a yyyy-mm-dd date from the input array (or the default) and throws 422 when it is not a real date.
function in_date(array $a, string $key, ?string $default = null): string
{
    $v = $a[$key] ?? $default;
    if (!is_string($v) || !valid_date($v)) {
        throw new ApiError('Choose a valid date.', 422);
    }
    return $v;
}

/**
 * this accepts "yyyy-mm-dd hh:mm" or "yyyy-mm-ddthh:mm" and returns "yyyy-mm-dd hh:mm:00". null or an empty text gives null.
 * the hour must be 0 to 23, the minute 0 to 59, the date must be real and the year must be from 2000 to 2100, otherwise it throws 422.
 */
function in_datetime(mixed $v): ?string
{
    //this means no date and time was given, which is allowed.
    if ($v === null || $v === '') {
        return null;
    }
    //this checks the shape, the real date, the hour and minute limits, and the year range in one condition.
    if (!is_string($v) || !preg_match('/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/', $v, $m) || !valid_date($m[1])
        || (int) $m[2] > 23 || (int) $m[3] > 59 || (int) substr($m[1], 0, 4) < 2000 || (int) substr($m[1], 0, 4) > 2100) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    //this builds the text for mysql, with the seconds set to 00.
    return "{$m[1]} {$m[2]}:{$m[3]}:00";
}

/**
 * this reads a full timestamp such as "2026-12-05t21:40:25+08:00" and returns it in philippine time as "yyyy-mm-dd hh:mm:ss".
 * a timezone inside the text is respected and then converted. a bad text, or a year outside 2000 to 2100, throws 422.
 */
function in_iso(mixed $v): string
{
    //this reads the text with the date parser of php. note that an empty text means the current time in php, so only invalid text throws.
    try {
        $d = new DateTime(is_string($v) ? $v : '');
    } catch (Exception) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    //this converts the time to the app timezone (philippine time), whatever timezone the text had.
    $d->setTimezone(new DateTimeZone(date_default_timezone_get()));
    //this is the year range rule (2000 to 2100).
    if ((int) $d->format('Y') < 2000 || (int) $d->format('Y') > 2100) {
        throw new ApiError('Choose a valid date and time.', 422);
    }
    return $d->format('Y-m-d H:i:s');
}

/* ------------------------------------------------------------------- dates */

//this gives the current date and time as yyyy-mm-dd hh:mm:ss in the app timezone, the shape that mysql uses.
function now_s(): string
{
    return date('Y-m-d H:i:s');
}

//this gives today's date as yyyy-mm-dd in the app timezone.
function today_s(): string
{
    return date('Y-m-d');
}

//this turns a mysql date and time into iso 8601 text (like 2026-12-05t21:40:25+08:00) that js can read, and keeps null or empty as null.
function iso(?string $s): ?string
{
    return ($s === null || $s === '') ? null : (new DateTime($s))->format('c');
}

//this adds days to a yyyy-mm-dd text (a negative n goes back) and returns a new yyyy-mm-dd text. the plus sign is added by hand for positive numbers because modify needs it.
function add_days(string $ymd, int $n): string
{
    return (new DateTime($ymd))->modify(($n >= 0 ? '+' : '') . $n . ' days')->format('Y-m-d');
}

//this removes everything that is not a digit, so 0912-345-6789 and 0912 345 6789 give the same text (the same job as phonekey in ui.js).
function phone_key(string $phone): string
{
    return (string) preg_replace('/\D/', '', $phone);
}

/**
 * this gives a philippine mobile number as "09xx-xxx-yyyy", or null when it is not one. a +63 or 63 start is read as 0.
 * only digits, spaces, dashes, plus and brackets may be typed, and the digits must make 11 numbers that start with 09.
 */
function ph_mobile(string $phone): ?string
{
    //this rejects text that has letters or other characters, only digits, spaces, dashes, plus and brackets are allowed.
    if (!preg_match('/^[\d\s\-+()]+$/', $phone)) {
        return null;
    }
    //this keeps only the digits.
    $d = phone_key($phone);
    //this changes the international form (639 and 9 more digits, 12 in total) to the local form that starts with 0.
    if (strlen($d) === 12 && str_starts_with($d, '639')) {
        $d = '0' . substr($d, 2);
    }
    //this is the final rule: 11 digits that start with 09.
    if (!preg_match('/^09\d{9}$/', $d)) {
        return null;
    }
    //this writes it as 09xx-xxx-yyyy.
    return substr($d, 0, 4) . '-' . substr($d, 4, 3) . '-' . substr($d, 7);
}

//this makes the letters for the avatar: the first letter of the first word and the first letter of the last word, in capitals.
//this gives one letter for a one word name, and a question mark for an empty name.
function initials(string $name): string
{
    //this splits the name on spaces, and the or empty list part avoids a problem when the split fails.
    $parts = preg_split('/\s+/', trim($name)) ?: [''];
    $first = $parts[0] ?? '';
    //this builds the letters, and the last word is only used when there is more than one word.
    $s = $first === '' ? '?' : strtoupper(substr($first, 0, 1)) . (count($parts) > 1 ? strtoupper(substr(end($parts), 0, 1)) : '');
    return $s;
}

/* ------------------------------------------------------------------ labels */

//this group is the label tables. the key is the value saved in the database and the value is the text shown to people.
//this must stay in sync with the label tables in ui.js and with the values in the database, so the spelling of the keys has to match everywhere.
//this is ayos na yung php side, pag may bagong status o role, dagdag lang dito at sa ui.js.
//this table holds the three built-in services (wash, dry and wash and dry), the same codes that upgrade_catalog() copies for every shop.
const SERVICES = ['wash' => 'Wash', 'dry' => 'Dry', 'both' => 'Wash and dry'];
//this table holds the detergent choices: own is the customer's own detergent, shop is the shop's detergent, and none is for services that do not need one.
const DETERGENTS = ['own' => 'Own detergent', 'shop' => 'Shop detergent', 'none' => 'Not needed'];
//this table holds the order statuses in the order of the laundry job: received, washing, drying, ready, done.
const STATUSES = ['received' => 'Received', 'washing' => 'Washing', 'drying' => 'Drying', 'ready' => 'Ready', 'done' => 'Done'];
//this table holds the account roles. disabled is for accounts that were turned off, and customer and rider are for other apps (see account_block in auth.php).
const ROLES = ['owner' => 'Owner', 'staff' => 'Staff', 'rider' => 'Rider', 'customer' => 'Customer', 'disabled' => 'Disabled'];
//this table holds the expense categories.
const EXPENSE_CATEGORIES = ['supplies' => 'Supplies', 'utilities' => 'Utilities', 'transport' => 'Transport', 'wages' => 'Wages', 'other' => 'Other'];

/* ------------------------------------------------------------------- audit */

/**
 * this writes an audit entry (who did what and when). entries can be added but never edited or deleted from the app.
 * ctx is the signed in person (user and shop), action is a short word, details is free text cut to 500 characters,
 * and orderid and number link the entry to an order when it is about one.
 */
function log_audit(array $ctx, string $action, string $details, ?int $orderId = null, ?int $number = null): void
{
    //this saves the entry with the shop, the time now, and the name and role of the person who did it (taken from the session, never from typed input).
    q(
        'INSERT INTO audit_log (shop_id, at, by_name, by_role, action, details, order_id, order_number) VALUES (?,?,?,?,?,?,?,?)',
        [$ctx['user']['shop_id'], now_s(), $ctx['user']['name'], $ctx['user']['role'], $action, cut($details, 500), $orderId, $number]
    );
}

/* ------------------------------------------------------------ page headers */

/**
 * this sends the security headers for the html pages (login, app, print view). call it before any output.
 */
function send_page_headers(): void
{
    //this tells the browser the page is html in utf-8.
    header('Content-Type: text/html; charset=utf-8');
    //this stops the browser from guessing a different file type than the one declared.
    header('X-Content-Type-Options: nosniff');
    //this stops other sites from showing this page inside a frame (clickjacking).
    header('X-Frame-Options: DENY');
    //this only sends the referrer to pages of the same site.
    header('Referrer-Policy: same-origin');
    //this security policy only allows scripts, images and styles from the same site (plus inline styles and data images), blocks framing and a changed base url,
    //this also only lets forms post to this site. that is why print.js is an external file, because inline scripts are blocked.
    header("Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    //this tells the browser not to keep a copy of the page, so signed in pages are not shown again from the cache after sign out.
    header('Cache-Control: no-store');
}

//this escapes text for safe output inside html (quotes included, bad utf-8 replaced), like esc() in ui.js. use it for every typed value that is printed in a page.
function e(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>