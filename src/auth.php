<?php
declare(strict_types=1);
//this are validations for log ins and other requiring a email or anything related to logging in (too tired to explain).
/**
 * what someone typed on the sign-in screen, as it is stored lowercase. an old-style login that ends with the
 * shop's former fake domain (owner@laundrytrack.local) is read as the plain username (owner).
 */
function login_identifier(string $v): string
{
    $v = strtolower(trim($v));
    $suffix = '@' . strtolower((string) cfg('login_domain', 'laundrytrack.local'));
    return str_ends_with($v, $suffix) ? substr($v, 0, -strlen($suffix)) : $v;
}

/** validations a username is 2 to 30 letters, numbers, dots, dashes or underscores. returns it in lowercase. */
function check_username(string $v): string
{
    $v = strtolower(trim($v));
    if (!preg_match('/^[a-z0-9._-]{2,30}$/', $v)) {
        throw new ApiError('Use 2 to 30 letters, numbers, dots, dashes or underscores for the username.', 422, 'bad_username');
    }
    return $v;
}

/** an email is optional. returns null when it is empty, otherwise the address in lowercase. */
function check_optional_email(string $v): ?string
{
    $v = strtolower(trim($v));
    if ($v === '') {
        return null;
    }
    if (strlen($v) > 190 || !filter_var($v, FILTER_VALIDATE_EMAIL)) {
        throw new ApiError('Enter a valid email address, or leave it empty.', 422, 'bad_email');
    }
    return $v;
}

/** stops when another account already uses this username or email. $exceptid is the account being edited. */
function ensure_account_free(string $username, ?string $email, ?int $exceptId = null): void
{
    if (row('SELECT id FROM users WHERE username=? AND id<>?', [$username, $exceptId ?? 0])) {
        throw new ApiError('That username is already taken.', 409, 'username_taken');
    }
    if ($email !== null && row('SELECT id FROM users WHERE email=? AND id<>?', [$email, $exceptId ?? 0])) {
        throw new ApiError('That email already has an account.', 409, 'email_taken');
    }
}

/** the columns of a signed-in person. the username doubles as the name shown in the app and recorded in logs. */
const USER_COLUMNS = 'id, shop_id, username AS name, username, email, role, default_password';

function load_user(int $id): ?array
{
    return row('SELECT ' . USER_COLUMNS . ' FROM users WHERE id=?', [$id]);
}

/** "sunny wash & dry" becomes "sunny-wash-and-dry" (letters, numbers and dashes only). */
function shop_slug(string $name): string
{
    $s = strtolower($name);
    $s = str_replace('&', 'and', $s);
    $s = (string) preg_replace('/[^a-z0-9]+/', '-', $s);
    $s = trim($s, '-');
    return $s === '' ? 'shop' : $s;
}

function shop_row(?string $shopId): ?array
{
    return $shopId ? row('SELECT * FROM shops WHERE id=?', [$shopId]) : null;
}

function shop_active(array $shop): bool
{
    return in_array($shop['status'], ['trial', 'active'], true) && strtotime($shop['valid_until']) > time();
}

function shop_json(array $shop): array
{
    $secs = strtotime($shop['valid_until']) - time();
    return [
        'id' => $shop['id'],
        'name' => $shop['name'],
        'status' => $shop['status'],
        'plan' => $shop['plan'],
        'validUntil' => iso($shop['valid_until']),
        'daysLeft' => (int) ($secs / 86400), // whole days, rounded toward zero
    ];
}

function user_json(array $u): array
{
    return [
        'id' => (int) $u['id'],
        'name' => $u['name'],
        'username' => $u['username'] ?? $u['name'],
        'email' => $u['email'],
        'role' => $u['role'],
        'roleLabel' => ROLES[$u['role']] ?? $u['role'],
        'initials' => initials($u['name']),
        'defaultPassword' => (bool) $u['default_password'],
    ];
}

/** the person signed in on this session, with their shop. null when nobody is signed in. */
function session_ctx(): ?array
{
    start_session();
    $uid = $_SESSION['uid'] ?? null;
    if (!$uid) {
        return null;
    }
    $user = load_user((int) $uid);
    if (!$user) {
        $_SESSION = [];
        return null;
    }
    return ['user' => $user, 'shop' => shop_row($user['shop_id'])];
}

/** returns a title and message when this account may not use the management site, otherwise null. */
function account_block(array $ctx): ?array
{
    $u = $ctx['user'];
    $shop = $ctx['shop'];
    $shopName = $shop['name'] ?? 'the shop';
    if ($u['role'] === 'disabled') {
        return ['title' => 'Account disabled', 'text' => "Your access to $shopName has been turned off. Ask the shop owner to turn it back on."];
    }
    if ($u['role'] === 'customer' || $u['role'] === 'rider') {
        $app = $u['role'];
        return ['title' => "Use the $app app", 'text' => "This account is for the $app app. The management site is for shop staff and owners."];
    }
    if (!$u['shop_id']) {
        return ['title' => 'Shop not found', 'text' => 'This account is not linked to a shop. Ask the shop owner to set it up again.'];
    }
    if (!$shop) {
        return ['title' => 'Shop not found', 'text' => 'We could not find your shop. Ask the provider for help.'];
    }
    if (!shop_active($shop)) {
        $expired = strtotime($shop['valid_until']) <= time();
        $date = date('j/n/Y', strtotime($shop['valid_until']));
        return $expired
            ? ['title' => 'Subscription ended', 'text' => "{$shop['name']} ended on $date. Renew the plan to keep using LaundryTrack. Your records are kept."]
            : ['title' => 'Shop suspended', 'text' => "{$shop['name']} has been suspended. Contact the provider to turn it back on. Your records are kept."];
    }
    return null;
}

/**
 * checks the request is allowed. $level is:
 *   'session' any signed-in account (even one that is blocked)
 *   'user'    an active owner or staff member
 *   'owner'   an active owner
 */
function require_user(string $level): array
{
    $ctx = session_ctx();
    if (!$ctx) {
        throw new ApiError('Sign in to continue.', 401, 'auth');
    }
    if ($level === 'session') {
        return $ctx;
    }
    if (account_block($ctx) !== null) {
        throw new ApiError('This account cannot use the shop right now.', 403, 'blocked');
    }
    if ($level === 'owner' && $ctx['user']['role'] !== 'owner') {
        throw new ApiError('Only the shop owner can do this.', 403, 'forbidden');
    }
    return $ctx;
}

/** starts a fresh session for a user (protects against session fixation). returns the csrf token. */
function start_user_session(int $uid, bool $remember): string
{
    start_session();
    session_regenerate_id(true);
    $_SESSION = ['uid' => $uid, 'csrf' => bin2hex(random_bytes(32))];
    if ($remember) {
        setcookie(session_name(), session_id(), [
            'expires' => time() + 30 * 86400,
            'path' => cookie_path(),
            'httponly' => true,
            'samesite' => 'Lax',
            'secure' => is_https(),
        ]);
    }
    q('UPDATE users SET last_login=? WHERE id=?', [now_s(), $uid]);
    return $_SESSION['csrf'];
}

function end_user_session(): void
{
    start_session();
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) {
        setcookie(session_name(), '', ['expires' => time() - 3600, 'path' => cookie_path(), 'httponly' => true, 'samesite' => 'Lax']);
        session_destroy();
    }
}

/** at least 8 characters with letters and numbers (used when people choose their own password). */
function check_new_password(string $p): void
{
    if (strlen($p) < 8 || !preg_match('/[A-Za-z]/', $p) || !preg_match('/\d/', $p)) {
        throw new ApiError('Use at least 8 characters with letters and numbers.', 422);
    }
}
