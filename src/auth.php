<?php
declare(strict_types=1);
//this are validations for log ins and other requiring a email or anything related to logging in (too tired to explain).
//this file is the account side of the api: how a person is identified, and how usernames, emails and passwords are checked.
//this file also decides who is allowed to use which part of the app.
//this is also where a session is started and ended, and where an account or shop gets blocked from the management site.
//this file depends on bootstrap.php (cfg, row, q, apierror, roles, iso, initials, start_session), so that file must be loaded first.
//this is ayos na yung php part dito, ako na bahala sa js na gumamit ng mga error code (bad_username, blocked, auth) at ipakita sa screen.

/**
 * this cleans up what someone typed in the username box on the sign-in screen and returns it trimmed and in lowercase.
 * the older version of the app saved logins as an email with a fake shop domain (like owner@laundrytrack.local).
 * when the typed text ends with that domain (login_domain in config.php, laundrytrack.local by default) the domain is cut off,
 * so the old style login still works and is read as the plain username (owner). a real email is not changed.
 */
function login_identifier(string $v): string
{
    //this makes the text lowercase and removes the spaces around it, so capital letters or extra spaces never block a login.
    $v = strtolower(trim($v));
    //this builds the old fake domain ending, like @laundrytrack.local, from config. the second value of cfg() is used when config.php has no login_domain.
    $suffix = '@' . strtolower((string) cfg('login_domain', 'laundrytrack.local'));
    //this cuts the fake domain off when the text ends with it, otherwise the text is returned as it is.
    return str_ends_with($v, $suffix) ? substr($v, 0, -strlen($suffix)) : $v;
}

/**
 * this is the rule for a username: 2 to 30 characters, only letters, numbers, dots, dashes or underscores.
 * the text is trimmed and made lowercase first, so capital letters are accepted but saved as lowercase.
 * it returns the clean username, or throws an apierror 422 with the code bad_username (the screen shows the message to the person).
 */
function check_username(string $v): string
{
    //this trims and lowercases first, so the rule below only needs to check lowercase characters.
    $v = strtolower(trim($v));
    //this pattern allows only a to z, 0 to 9, dot, dash and underscore, with a length of 2 to 30. anything else is rejected.
    if (!preg_match('/^[a-z0-9._-]{2,30}$/', $v)) {
        //this 422 means the data that was sent cannot be accepted, and bad_username is the code that js can check.
        throw new ApiError('Use 2 to 30 letters, numbers, dots, dashes or underscores for the username.', 422, 'bad_username');
    }
    return $v;
}

/**
 * this checks an email, which is optional. an empty text gives null (no email saved), otherwise the address is returned in lowercase.
 * it throws bad_email when the text is longer than 190 characters (the size of the email column) or is not a valid email address.
 */
function check_optional_email(string $v): ?string
{
    //this lowercases and trims the address, so the same email typed in capitals is saved the same way.
    $v = strtolower(trim($v));
    //this means the person left the email empty, which is allowed, so there is nothing to save.
    if ($v === '') {
        return null;
    }
    //this checks the length (190 is the size of the email column in the database) and the format with the email filter of php.
    if (strlen($v) > 190 || !filter_var($v, FILTER_VALIDATE_EMAIL)) {
        throw new ApiError('Enter a valid email address, or leave it empty.', 422, 'bad_email');
    }
    return $v;
}

/**
 * this stops the request when another account already uses this username or email, because both must be unique.
 * exceptid is the id of the account being edited, so a person can save their own account without clashing with themselves.
 * pass null when creating a new account. it throws username_taken or email_taken with status 409 (conflict).
 */
function ensure_account_free(string $username, ?string $email, ?int $exceptId = null): void
{
    //this looks for any other account with the same username. id<>? skips the account being edited, and 0 matches no real account when creating a new one.
    if (row('SELECT id FROM users WHERE username=? AND id<>?', [$username, $exceptId ?? 0])) {
        throw new ApiError('That username is already taken.', 409, 'username_taken');
    }
    //this does the same check for the email, but only when an email was given, because an empty email is allowed for many accounts.
    if ($email !== null && row('SELECT id FROM users WHERE email=? AND id<>?', [$email, $exceptId ?? 0])) {
        throw new ApiError('That email already has an account.', 409, 'email_taken');
    }
}

/**
 * this is the list of columns that are loaded for a signed in person. username is selected twice on purpose:
 * once as name (the username doubles as the name shown in the app and recorded in logs, there is no separate full name) and once as username.
 * default_password tells if the person still has a temporary password. the password hash is not loaded here at all.
 */
const USER_COLUMNS = 'id, shop_id, username AS name, username, email, role, default_password';

//this loads one account by id with the columns above, or null when the id does not exist.
function load_user(int $id): ?array
{
    return row('SELECT ' . USER_COLUMNS . ' FROM users WHERE id=?', [$id]);
}

/**
 * this turns a shop name into a url friendly text: "sunny wash & dry" becomes "sunny-wash-and-dry".
 * only letters, numbers and dashes are kept. a name with nothing usable gives the fallback text "shop".
 */
function shop_slug(string $name): string
{
    //this makes the name lowercase, writes the & sign as the word and, turns every group of other characters into one dash, then trims the dashes from both ends.
    $s = strtolower($name);
    $s = str_replace('&', 'and', $s);
    $s = (string) preg_replace('/[^a-z0-9]+/', '-', $s);
    $s = trim($s, '-');
    //this uses shop as the fallback, so the slug is never empty.
    return $s === '' ? 'shop' : $s;
}

//this loads the shop of an account by its id, or null when the account has no shop id or the shop was not found.
function shop_row(?string $shopId): ?array
{
    return $shopId ? row('SELECT * FROM shops WHERE id=?', [$shopId]) : null;
}

//this tells if the shop may be used right now: its status must be trial or active, and the valid until date must still be in the future.
//this also passes true to in_array, so the type is compared too and not only the value.
function shop_active(array $shop): bool
{
    return in_array($shop['status'], ['trial', 'active'], true) && strtotime($shop['valid_until']) > time();
}

//this builds the shop data that is sent to the js side (the auth.me answer). the date is changed to iso text so js can read it.
function shop_json(array $shop): array
{
    //this is the time left in seconds until the shop expires, and it is negative when the date already passed.
    $secs = strtotime($shop['valid_until']) - time();
    return [
        'id' => $shop['id'],
        'name' => $shop['name'],
        'status' => $shop['status'],
        'plan' => $shop['plan'],
        'validUntil' => iso($shop['valid_until']),
        //this counts the whole days left. the int cast rounds toward zero, so 0 means the end date is less than a day away (coming or just passed).
        //this is the value that the js side uses for the ends in days banner, and a negative number means it already ended.
        'daysLeft' => (int) ($secs / 86400),
    ];
}

//this builds the account data that is sent to the js side. only safe fields are included, and the password hash is never sent.
function user_json(array $u): array
{
    return [
        'id' => (int) $u['id'],
        'name' => $u['name'],
        //this falls back to the name when the username is missing, which keeps old rows working.
        'username' => $u['username'] ?? $u['name'],
        'email' => $u['email'],
        'role' => $u['role'],
        //this is the readable role text from the roles table in bootstrap.php, or the plain role when it is not in the table.
        'roleLabel' => ROLES[$u['role']] ?? $u['role'],
        //this is the one or two letters shown in the avatar circle.
        'initials' => initials($u['name']),
        //this is true while the person still uses a temporary password, so the app shows the change password banner.
        'defaultPassword' => (bool) $u['default_password'],
    ];
}

/**
 * this finds the person signed in on this session together with their shop, or null when nobody is signed in.
 * the session only keeps the account id (uid), and everything else is loaded fresh from the database on every request,
 * so a role change or a blocked shop takes effect right away without signing out.
 */
function session_ctx(): ?array
{
    //this opens the php session (it does nothing when it is already open).
    start_session();
    //this reads the account id that was saved at sign in. there is no id when nobody signed in.
    $uid = $_SESSION['uid'] ?? null;
    if (!$uid) {
        return null;
    }
    //this loads the account again from the database, so the data is always fresh.
    $user = load_user((int) $uid);
    //this means the account was deleted after signing in, so the session is emptied and the person counts as signed out.
    if (!$user) {
        $_SESSION = [];
        return null;
    }
    //this returns the account and its shop together (the shop is null for an account without one).
    return ['user' => $user, 'shop' => shop_row($user['shop_id'])];
}

/**
 * this decides if an account may use the management site. it returns a title and a message (shown on the blocked screen in the app),
 * or null when everything is fine. the checks run in this order: disabled account, customer or rider account (they use other apps),
 * no shop linked, shop not found, then a shop that is suspended or whose trial or subscription already ended.
 */
function account_block(array $ctx): ?array
{
    $u = $ctx['user'];
    $shop = $ctx['shop'];
    //this is the shop name used in the messages, with the words the shop as a fallback when there is no shop.
    $shopName = $shop['name'] ?? 'the shop';
    //this account was turned off by the owner.
    if ($u['role'] === 'disabled') {
        return ['title' => 'Account disabled', 'text' => "Your access to $shopName has been turned off. Ask the shop owner to turn it back on."];
    }
    //this account belongs to the customer app or the rider app, not to this management site, so the message tells which app to use.
    if ($u['role'] === 'customer' || $u['role'] === 'rider') {
        $app = $u['role'];
        return ['title' => "Use the $app app", 'text' => "This account is for the $app app. The management site is for shop staff and owners."];
    }
    //this account has no shop id at all.
    if (!$u['shop_id']) {
        return ['title' => 'Shop not found', 'text' => 'This account is not linked to a shop. Ask the shop owner to set it up again.'];
    }
    //this account has a shop id, but the shop row is missing in the database.
    if (!$shop) {
        return ['title' => 'Shop not found', 'text' => 'We could not find your shop. Ask the provider for help.'];
    }
    //this shop is not active, so the person sees why: the plan ended, or the shop was suspended.
    if (!shop_active($shop)) {
        //this is true when the valid until date already passed. it is false when the status itself is not trial or active (suspended).
        $expired = strtotime($shop['valid_until']) <= time();
        //this formats the end date like 5/12/2026 (day, month, year) for the message.
        $date = date('j/n/Y', strtotime($shop['valid_until']));
        //this chooses the message: subscription ended for an expired date, shop suspended otherwise. the records are kept in both cases.
        return $expired
            ? ['title' => 'Subscription ended', 'text' => "{$shop['name']} ended on $date. Renew the plan to keep using LaundryTrack. Your records are kept."]
            : ['title' => 'Shop suspended', 'text' => "{$shop['name']} has been suspended. Contact the provider to turn it back on. Your records are kept."];
    }
    //this means no problem was found, so the account may use the shop.
    return null;
}

/**
 * this is the gate that every api action goes through to check the request is allowed. it returns the session context (user and shop).
 * level is:
 *   'session' any signed-in account (even one that is blocked)
 *   'user'    an active owner or staff member
 *   'owner'   an active owner
 * it throws 401 auth when nobody is signed in, 403 blocked when the account or shop cannot use the app,
 * and 403 forbidden when a staff member tries something that is only for the owner.
 */
function require_user(string $level): array
{
    //this finds who is signed in, if anyone.
    $ctx = session_ctx();
    //this 401 makes the js side send the person to the login page (see api.js).
    if (!$ctx) {
        throw new ApiError('Sign in to continue.', 401, 'auth');
    }
    //this level only needs a signed in account, so it stops here, even for a blocked account. the app uses it to show the blocked screen.
    if ($level === 'session') {
        return $ctx;
    }
    //this blocks disabled accounts, customer and rider accounts, and shops that ended or were suspended. the js side reloads on this blocked code.
    if (account_block($ctx) !== null) {
        throw new ApiError('This account cannot use the shop right now.', 403, 'blocked');
    }
    //this is the owner only rule, so a staff member gets forbidden even if the button is hidden in js.
    if ($level === 'owner' && $ctx['user']['role'] !== 'owner') {
        throw new ApiError('Only the shop owner can do this.', 403, 'forbidden');
    }
    return $ctx;
}

/**
 * this starts a fresh session for a user after a correct sign in, and returns the csrf token for the js side.
 * the session id is regenerated to protect against session fixation (an attacker cannot reuse an id they set before the sign in).
 * remember true keeps the cookie for 30 days, otherwise it lasts only until the browser closes.
 */
function start_user_session(int $uid, bool $remember): string
{
    //this makes sure a session is open before changing it.
    start_session();
    //this gives the person a new session id and deletes the old one on the server.
    session_regenerate_id(true);
    //this replaces everything in the session with only the account id and a new random csrf token (64 hex characters).
    $_SESSION = ['uid' => $uid, 'csrf' => bin2hex(random_bytes(32))];
    //this is the keep me signed in checkbox. without it the cookie has no expiry and ends when the browser closes.
    if ($remember) {
        //this sends the session cookie again with an expiry of 30 days. httponly hides it from js, samesite lax limits cross site sending,
        //this makes secure only on when the site uses https.
        setcookie(session_name(), session_id(), [
            'expires' => time() + 30 * 86400,
            'path' => cookie_path(),
            'httponly' => true,
            'samesite' => 'Lax',
            'secure' => is_https(),
        ]);
    }
    //this saves the time of the sign in.
    q('UPDATE users SET last_login=? WHERE id=?', [now_s(), $uid]);
    //this csrf token is sent to js, which puts it in the x-csrf-token header of every post.
    return $_SESSION['csrf'];
}

//this signs the person out: it empties the session data, expires the session cookie in the browser and destroys the session on the server.
function end_user_session(): void
{
    start_session();
    $_SESSION = [];
    //this only runs when a session is really open. the cookie is sent back with a time in the past, so the browser deletes it.
    if (session_status() === PHP_SESSION_ACTIVE) {
        setcookie(session_name(), '', ['expires' => time() - 3600, 'path' => cookie_path(), 'httponly' => true, 'samesite' => 'Lax']);
        session_destroy();
    }
}

/**
 * this is the rule for a new password: at least 8 characters with at least one letter and one number.
 * it is used when people choose their own password. the js side (the change password dialog) checks the same rule,
 * but this check is the real one, because js can be skipped.
 */
function check_new_password(string $p): void
{
    //this checks the length, then one letter, then one number. the message is the same for all three, so it matches the js dialog.
    if (strlen($p) < 8 || !preg_match('/[A-Za-z]/', $p) || !preg_match('/\d/', $p)) {
        throw new ApiError('Use at least 8 characters with letters and numbers.', 422);
    }
}
?>