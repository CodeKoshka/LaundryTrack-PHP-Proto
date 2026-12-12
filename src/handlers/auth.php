<?php
declare(strict_types=1);

/**
 * handlers/auth.php: signing in, signing out, first-run setup and changing your own password.
 *
 * routes handled here (see the route table in api.php):
 *  - auth.me               GET   any signed-in account, even a blocked one. Says who is signed in and sends the starting data.
 *  - auth.login            POST  public
 *  - auth.logout           POST  public
 *  - auth.setup            POST  public, only works while no shop exists yet
 *  - auth.change_password  POST  owner or staff
 *
 * rules:
 *  - a handler gets $ctx (the signed-in context) or null on public routes, and returns a plain array. api.php turns it into json.
 *  - problems are reported by throwing ApiError(message, http status, short code).
 *  - an error message can have two lines. The first line is the title and the second line is the detail, split by a newline.
 *    The sign-in page has an alert-title and an alert-text slot for exactly this.
 *  - passwords are only ever stored as hashes made by password_hash(). The plain password is never saved or logged.
 */

/**
 * everything the app needs right after sign-in. blocked accounts get a message instead.
 *
 * route: GET auth.me, level "session" (any signed-in account, so a blocked account can still be told why).
 *
 * what it returns:
 *  - always: a fresh csrf token, the user, and three safe values from config.php.
 *  - normal account: the shop, the service and detergent catalog, whether prices were ever set, and the theme color.
 *  - blocked account: only a "blocked" message and the shop name. Nothing else about the shop is sent.
 */
function api_auth_me(array $ctx): array
{
    //this takes the account out of the context. $ctx['user'] and $ctx['shop'] were loaded from the session by the server, not from anything the browser typed.
    $user = $ctx['user'];
    //this starts the reply with the parts every account gets, blocked or not.
    $out = [
        //this sends the session's csrf token so the page can send it back on every POST request. api.php checks it with csrf_check().
        'csrf' => csrf_token(),
        //this is the signed-in person in the shape the app uses. user_json() most likely picks the safe fields, so the password hash never leaves the server.
        'user' => user_json($user),
        //this passes only three values from config.php to the browser. Never add secrets here (like the database password), because everything in this reply can be seen in the browser.
        'config' => [
            'shopLocation' => (string) cfg('shop_location', ''),
            'unclaimedDays' => (int) cfg('unclaimed_days', 3),
            'trackingBaseUrl' => (string) cfg('tracking_base_url', ''),
        ]
    ];
    //this asks if the account is blocked from using the app, for example when it has been disabled. account_block() gives back a message to show, or null when everything is fine.
    $block = account_block($ctx);
    //this is the blocked path. The reply carries the message and the shop name only, and ends here, so a blocked account never receives the catalog, prices or theme.
    if ($block !== null) {
        $out['blocked'] = $block;
        $out['shop'] = $ctx['shop'] ? ['name' => $ctx['shop']['name']] : ['name' => 'LaundryTrack'];
        return $out;
    }
    //this is the normal path. The account is allowed in, so the rest of the starting data is added below.
    $shopId = $ctx['shop']['id'];
    //this is the shop details (name and so on) for the menu and the claim slips.
    $out['shop'] = shop_json($ctx['shop']);
    //this is the active services and detergents with their current prices, used by the order form.
    $out['catalog'] = catalog_json(get_catalog($shopId));
    //this tells the app if the owner ever saved or deleted a price. While it is false, the app can show the "set your service prices" step.
    $out['pricesConfigured'] = prices_configured($shopId);
    //this is the shop's theme color and the seconds left before a new color may be published again.
    $out['brand'] = brand_json($shopId);
    //ako na bahala sa php pa ayos nung js part
    //this means the js reads these exact keys (csrf, user, config, shop, catalog, pricesConfigured, brand, blocked), so renaming one here breaks the app.
    return $out;
}

//this is POST auth.login. It is public because the person is not signed in yet, so $ctx is null and is not used.
//this checks the typed username (or email) and password and, if they are right, starts the session and hands back a new csrf token.
//this is the most sensitive function in the project. The wrong password message stays vague, failures are counted, and the work done for a missing account matches the work done for a wrong password.
function api_auth_login(?array $ctx): array
{
    //this reads the request body. input() returns the decoded json the browser sent, as an array.
    $in = input();
    //this reads the typed username or email as text. It is required and limited to 190 characters. The last value is the field name used in the error message.
    $username = in_str($in, 'username', 190, true, 'Username or email');
    //this only accepts a real string for the password and turns anything else into ''. This also blocks tricks like sending a list instead of text.
    $password = is_string($in['password'] ?? null) ? $in['password'] : '';
    //this stops an empty password right away with a 422 (the data is not valid), before any database work is done.
    if ($password === '') {
        throw new ApiError('Enter your password', 422);
    }
    //this cleans the typed login into one standard form. It is where the old fake email ending from login_domain in config.php is read as the plain username.
    $ident = login_identifier($username);
    //this gets the address of the person who is calling, used for the guessing limit below.
    $ip = client_ip();

    //this slows down password guessing: 5 failures per account or 20 failures per address in 15 minutes.
    //this works by saving every failed try in the login_attempts table and counting the recent ones below.
    //this is housekeeping. It deletes failed tries older than a day (86400 seconds) on every login, so the table never grows forever.
    q('DELETE FROM login_attempts WHERE attempted_at < ?', [date('Y-m-d H:i:s', time() - 86400)]);
    //this is the start of the counting window: 900 seconds, which is 15 minutes, ago.
    $since = date('Y-m-d H:i:s', time() - 900);
    //this counts the recent failed tries for this account. The email column holds whatever login was typed (username or email), already cleaned into $ident.
    $byEmail = (int) val('SELECT COUNT(*) FROM login_attempts WHERE email=? AND attempted_at>=?', [$ident, $since]);
    //this counts the recent failed tries from this address, no matter which account was tried.
    $byIp = (int) val('SELECT COUNT(*) FROM login_attempts WHERE ip=? AND attempted_at>=?', [$ip, $since]);
    //this blocks the try with a 429 (too many requests) when either limit is reached. The message has two lines: a title and a detail.
    if ($byEmail >= 5 || $byIp >= 20) {
        throw new ApiError("Too many attempts\nTry again in a few minutes.", 429, 'too_many');
    }

    //this finds the account. A match on the username column or on the email column both count, which is why people can sign in with either.
    $user = row('SELECT id, password_hash FROM users WHERE username=? OR email=?', [$ident, $ident]);
    //this always runs one password check, even when no account was found, so a missing account takes about as long as a wrong password.
    //this matters because an attacker could otherwise measure the reply time to learn which usernames exist.
    $hash = $user['password_hash'] ?? password_hash('not-a-real-password', PASSWORD_DEFAULT);
    //this is the real test. password_verify() compares the typed password with the stored hash. A missing account always fails here because the fake hash never matches.
    if (!$user || !password_verify($password, $hash)) {
        //this saves the failed try (who was tried, from which address, and when). The rate limit above counts these rows.
        q('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?,?,?)', [$ident, $ip, now_s()]);
        //this answers with a vague 401 on purpose. It does not say if the username or the password was the wrong part, so it gives nothing away.
        throw new ApiError("Username or password is incorrect\nCheck your details and try again.", 401, 'invalid_credentials');
    }
    //this keeps hashes up to date. If php's default hashing method or cost changed since this password was saved, the hash is rebuilt now, while the plain password is available.
    if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
        q('UPDATE users SET password_hash=? WHERE id=?', [password_hash($password, PASSWORD_DEFAULT), $user['id']]);
    }
    //this clears the failed tries of this account after a good sign in, so a few old mistakes do not count against the person later.
    q('DELETE FROM login_attempts WHERE email=?', [$ident]);
    //this starts the session for this user and returns the new csrf token. !empty($in['remember']) is the "Remember me" box: when ticked, the session lasts longer.
    return ['csrf' => start_user_session((int) $user['id'], !empty($in['remember']))];
}

//this is POST auth.logout. It is public on purpose, so signing out still works when the session has already expired.
function api_auth_logout(?array $ctx): array
{
    //this ends the session on the server side (it clears the saved session data and the session cookie).
    end_user_session();
    return ['ok' => true];
}

/**
 * one-time setup: creates the shop with its default owner. only works while no shop exists yet.
 *
 * route: POST auth.setup (public, because nobody has an account yet).
 *
 * what happens, all or nothing inside one transaction:
 *  1. the shop row is created as a 13 day trial on the starter plan.
 *  2. the order counter starts at 1000, so the first order number is 1001.
 *  3. the starting services and detergent are added (prices are placeholders until the owner edits them).
 *  4. the owner account is created from default_owner_username and default_owner_password in config.php,
 *     with the default_password flag on so the app reminds the owner to change it.
 *  then the owner is signed in right away.
 *
 * rule: this prototype has one shop per database. Once any shop exists, this action refuses with 409.
 */
function api_auth_setup(?array $ctx): array
{
    //this reads the shop name typed on the first-run screen. It is required and limited to 120 characters.
    $name = in_str(input(), 'shopName', 120, true, 'Shop name');
    //this takes the owner's username from config.php and runs it through the same username rules used everywhere else, so a bad value in config.php fails here with a clear message.
    $username = check_username((string) cfg('default_owner_username'));
    //this is the one-time rule. If any shop already exists, setup is refused with 409, and the message reminds which username to sign in with.
    if ((int) val('SELECT COUNT(*) FROM shops') > 0) {
        throw new ApiError("This shop is already set up\nSign in with the username $username.", 409, 'exists');
    }
    //this turns the shop name into a short id that is safe to use in urls and tables (something like sunshine-laundry, the exact format is in shop_slug()).
    //this id is saved as shops.id and then used as shop_id in every other table.
    $slug = shop_slug($name);
    //this try is for one case only: two people pressing setup at the same moment. The database then refuses the second shop with a duplicate key error, which is handled at the catch below.
    try {
        //this runs everything inside a transaction through tx(). If any step fails, all the steps are undone, so there is never a half-made shop.
        //this also gives back the new owner's id, which is the value returned by the function below.
        $uid = tx(function () use ($name, $slug, $username) {
            //this creates the shop row: id (the slug), name, status trial, plan starter, valid until 13 days from now (13 * 86400 seconds), and the creation time.
            q(
                'INSERT INTO shops (id, name, status, plan, valid_until, created_at) VALUES (?,?,?,?,?,?)',
                [$slug, $name, 'trial', 'starter', date('Y-m-d H:i:s', time() + 13 * 86400), now_s()]
            );
            //this starts the order counter of this shop at 1000. next_order_number() in orders.php adds one first, so the first order is number 1001.
            q('INSERT INTO shop_counters (shop_id, orders) VALUES (?, 1000)', [$slug]);
            //this adds the starting services (Wash, Dry, Wash and dry) and the shop detergent, so the order form works on day one.
            seed_catalog($slug);
            //this creates the owner account. The name column copies the username, the email is NULL (not asked yet), and the password is hashed from default_owner_password in config.php.
            //this sets role to owner and default_password to 1, which is what makes the app remind the owner to change the password.
            q(
                'INSERT INTO users (shop_id, username, name, email, password_hash, role, default_password) VALUES (?,?,?,NULL,?,?,1)',
                [$slug, $username, $username, password_hash((string) cfg('default_owner_password'), PASSWORD_DEFAULT), 'owner']
            );
            //this returns the id of the user that was just inserted. It works because the users insert is the last insert in the transaction.
            return (int) db()->lastInsertId();
        });
    } catch (PDOException $e) {
        //this handles database errors. The code 23000 is the sql standard class for an integrity constraint, which here means the shop already exists.
        //this answers with the same friendly 409 as the early check above, because from the person's side it is the same situation.
        if ($e->getCode() === '23000') {
            throw new ApiError("This shop is already set up\nSign in with the username $username.", 409, 'exists');
        }
        //this passes every other kind of database error up to api.php, which logs it and answers with the generic server error.
        throw $e;
    }
    //this signs the new owner in right away, with remember on, so the first screen after setup is already inside the app.
    return ['csrf' => start_user_session($uid, true)];
}

//this is POST auth.change_password, for the signed-in person changing their own password. Owners also have a bigger form in settings.php (account_update).
function api_auth_change_password(array $ctx): array
{
    //this reads the request body (the decoded json), same as in login.
    $in = input();
    //this reads both passwords as plain text and turns anything that is not a string into ''.
    $current = is_string($in['currentPassword'] ?? null) ? $in['currentPassword'] : '';
    $new = is_string($in['newPassword'] ?? null) ? $in['newPassword'] : '';
    //this loads the stored hash of the signed-in person. The id comes from the session, so nobody can ask about another account.
    $hash = (string) val('SELECT password_hash FROM users WHERE id=?', [$ctx['user']['id']]);
    //this demands the current password first. It protects an open, unattended screen from someone quietly changing the password.
    if ($current === '' || !password_verify($current, $hash)) {
        throw new ApiError('Your current password is not correct.', 422, 'wrong_password');
    }
    //this checks the new password against the password rules (like the minimum length) and throws a clear error when it is too weak. The rules live in the helper.
    check_new_password($new);
    //this refuses a new password that is the same as the current one, since that would change nothing.
    if ($new === $current) {
        throw new ApiError('Choose a password that is different from the current one.', 422);
    }
    //this saves the new hash and sets default_password to 0, which switches off the reminder to change the default password.
    q('UPDATE users SET password_hash=?, default_password=0 WHERE id=?', [password_hash($new, PASSWORD_DEFAULT), $ctx['user']['id']]);
    //this gives this browser a fresh session id after a credential change. true also deletes the old session, which protects against session fixation.
    session_regenerate_id(true);
    return ['ok' => true];
}
?>