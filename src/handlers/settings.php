<?php
declare(strict_types=1);

/**
 * handlers/settings.php: everything on the owner's settings screen, plus the shop catalog helpers used by the other files.
 *
 * parts of this file:
 *  - services and detergents (the price list). The helpers here (get_catalog, find_service, ...) are also used by orders.php and auth.php.
 *  - the shop's theme color, with a cooldown between changes.
 *  - staff accounts: add, change role, reset password.
 *  - renaming the shop.
 *  - the owner's own account (username, email, password).
 *
 * rules:
 *  - all the api_settings_* routes are owner only (see the route table in api.php).
 *  - deleting a service or detergent only hides it (active=0). Old orders keep its name and the price they were made with.
 *  - every query is limited to the signed-in owner's shop id.
 *  - every change is written to the audit log with log_audit().
 */

/* ------------------------------------------------- services and detergents */

//this is the most active items allowed in each list (services, detergents). It keeps the order form short.
const MAX_CATALOG_ITEMS = 30;

/**
 * where each list is stored. these names are fixed here and never taken from a request.
 *
 * why it matters: a table name cannot be sent to the database as a ? parameter, so it is put in the sql text.
 * That is only safe because the name always comes from this fixed list, chosen with the $kind that the code gives, never from the browser.
 * prefix is the first letter of the generated code (s for services, d for detergents).
 */
const CATALOG_KINDS = [
    'service' => ['table' => 'shop_services', 'label' => 'Service', 'prefix' => 's'],
    'detergent' => ['table' => 'shop_detergents', 'label' => 'Detergent', 'prefix' => 'd'],
];

/**
 * the starting lists of a new shop. the prices are placeholders until the owner edits them.
 *
 * starting services: Wash 120 (uses detergent), Dry 120 (no detergent), Wash and dry 180 (uses detergent).
 * starting detergent: Shop detergent 30.
 * INSERT IGNORE means running it twice does not create duplicates, as long as the table has a unique key on the shop and the code.
 */
function seed_catalog(string $shopId): void
{
    //this is the list: code, name, price, and uses detergent (1 or 0).
    $services = [['wash', 'Wash', 120, 1], ['dry', 'Dry', 120, 0], ['both', 'Wash and dry', 180, 1]];
    //this goes through the list and unpacks each entry into four variables. $i + 1 becomes the sort order, so the order on screen is the order here.
    foreach ($services as $i => [$code, $name, $price, $uses]) {
        q(
            //this saves one service for this shop.
            'INSERT IGNORE INTO shop_services (shop_id, code, name, price, uses_detergent, sort_order) VALUES (?,?,?,?,?,?)',
            [$shopId, $code, $name, $price, $uses, $i + 1]
        );
    }
    q(
        //this adds the single starting detergent, the one the shop sells (the price is extra on top of the service).
        'INSERT IGNORE INTO shop_detergents (shop_id, code, name, price, sort_order) VALUES (?,?,?,?,?)',
        [$shopId, 'shop', 'Shop detergent', 30, 1]
    );
}

/**
 * every service and detergent of the shop, deleted ones included, because old orders still need their names.
 *
 * returns ['services' => rows, 'detergents' => rows]. Each row has an active flag. Use catalog_active() or catalog_json() to keep only the ones that can be chosen.
 */
function get_catalog(string $shopId): array
{
    //this keeps the services sql in one variable, because it is used twice below.
    $sqlServices = 'SELECT id, code, name, price, uses_detergent, active FROM shop_services WHERE shop_id=? ORDER BY sort_order, id';
    //this loads all the services in their sort order.
    $services = rows($sqlServices, [$shopId]);
    //this is a self repair. A shop with no services at all gets the starting list, so the order form is never empty.
    if (!$services) {
        seed_catalog($shopId); //this reloads the list after adding the starting one
        $services = rows($sqlServices, [$shopId]);
    }
    //this loads all the detergents, deleted ones included.
    $detergents = rows('SELECT id, code, name, price, active FROM shop_detergents WHERE shop_id=? ORDER BY sort_order, id', [$shopId]);
    //this returns both lists in one array, called the catalog by the other functions.
    return ['services' => $services, 'detergents' => $detergents];
}

//this keeps only the active rows. array_values renumbers the result from 0, so it becomes a json list and not an object.
function catalog_active(array $list): array
{
    return array_values(array_filter($list, static fn(array $r) => (int) $r['active'] === 1));
}

/**
 * what the browser needs: only the items that can be chosen on a new order.
 *
 * deleted items, sort numbers and the active flag are not sent. Types are cast, because the database gives everything back as text.
 */
function catalog_json(array $cat): array
{
    return [
        //this converts each active service. usesDetergent is a real true or false.
        'services' => array_map(static fn(array $s) => [
            'id' => (int) $s['id'],
            'code' => $s['code'],
            'name' => $s['name'],
            'price' => (int) $s['price'],
            'usesDetergent' => (bool) $s['uses_detergent'],
        ], catalog_active($cat['services'])),
        //this converts each active detergent. A detergent has no usesDetergent flag.
        'detergents' => array_map(static fn(array $d) => [
            'id' => (int) $d['id'],
            'code' => $d['code'],
            'name' => $d['name'],
            'price' => (int) $d['price'],
        ], catalog_active($cat['detergents'])),
    ];
}

/**
 * finds a service by its code. deleted ones are skipped unless $activeonly is false.
 *
 * orders store the code (not the name), so renaming a service never breaks old orders.
 * returns the service row, or null when it is not found.
 */
function find_service(array $cat, string $code, bool $activeOnly = true): ?array
{
    //this walks the services and returns the first one with the same code. The test is: same code, and (any state is fine, or the item is active).
    foreach ($cat['services'] as $s) {
        if ($s['code'] === $code && (!$activeOnly || (int) $s['active'] === 1)) {
            return $s;
        }
    }
    return null;
}

//this does the same for detergents, using the same $activeOnly rule. The codes own and none are not in the table, so they return null here.
function find_detergent(array $cat, string $code, bool $activeOnly = true): ?array
{
    foreach ($cat['detergents'] as $d) {
        if ($d['code'] === $code && (!$activeOnly || (int) $d['active'] === 1)) {
            return $d;
        }
    }
    return null;
}

//this is the readable name of a service for any order, even an old one. It tries the catalog (deleted ones too), then the fixed SERVICES names, and finally the raw code.
function service_label(array $cat, string $code): string
{
    return find_service($cat, $code, false)['name'] ?? (SERVICES[$code] ?? $code);
}

//this does the same for detergents, with the DETERGENTS names as the second choice.
function detergent_label(array $cat, string $code): string
{
    return find_detergent($cat, $code, false)['name'] ?? (DETERGENTS[$code] ?? $code);
}

//this is true once the shop's prices_set flag is 1. It is set whenever the owner saves or deletes any catalog item, so the app can tell if prices were ever reviewed.
function prices_configured(string $shopId): bool
{
    return (int) val('SELECT prices_set FROM shops WHERE id=?', [$shopId]) === 1;
}

/**
 * adds a new item, or changes the one named by "id". shared by services and detergents.
 *
 * $kind is 'service' or 'detergent' and picks the table from CATALOG_KINDS.
 *
 * rules:
 *  - a missing id means add, an id means edit.
 *  - the name is required (60 characters max), spaces are cleaned up, and it must be unique among the active items of the same list.
 *  - the price is a whole number from 0 to 100000 pesos.
 *  - a list can hold at most MAX_CATALOG_ITEMS active items.
 *  - a new item gets a generated code (letter plus 8 hex characters). The code never changes, even when the item is renamed.
 *  - a price change only affects new orders. Old orders keep their saved amounts.
 */
function catalog_save(array $ctx, string $kind): array
{
    //this picks the table and the display label from the fixed list, using the kind chosen by the code.
    $table = CATALOG_KINDS[$kind]['table'];
    $label = CATALOG_KINDS[$kind]['label'];
    //this is the lower case word (service or detergent) used inside the error messages.
    $word = strtolower($label);
    $shopId = $ctx['shop']['id'];
    $in = input();
    //this decides add or edit. A missing or empty id means add (null). Otherwise it must be a whole number of at least 1.
    $id = ($in['id'] ?? null) === null || $in['id'] === '' ? null : in_int($in, 'id', 1, PHP_INT_MAX, null, $label);
    //this reads the name. It is required and limited to 60 characters.
    $raw = in_str($in, 'name', 60, true, "$label name");
    //this cleans the name: any run of spaces, tabs or new lines becomes one space, and the ends are trimmed.
    $name = trim(preg_replace('/\s+/u', ' ', $raw) ?? $raw);
    //this reads the price in whole pesos, from 0 to 100000.
    $price = in_int($in, 'price', 0, 100000, null, 'Price');
    //this turns the "uses detergent" box into 1 or 0. It is only saved for services.
    $uses = empty($in['usesDetergent']) ? 0 : 1;
    //this catches a name that was only spaces, which is empty after the cleanup above.
    if ($name === '') {
        throw new ApiError("$label name is required.", 422);
    }
    //this blocks two names that the app already uses for its own choices (own detergent and not needed), so they cannot be confused.
    if ($kind === 'detergent' && in_array(strtolower($name), ['own detergent', 'not needed'], true)) {
        throw new ApiError('The app already uses that name. Choose a different one.', 422);
    }
    //this refuses a name that another active item already has. id<>? leaves out the item itself, and $id ?? 0 makes it work when adding (no id).
    if (row("SELECT id FROM $table WHERE shop_id=? AND active=1 AND name=? AND id<>?", [$shopId, $name, $id ?? 0])) {
        throw new ApiError("You already have a $word called $name.", 409);
    }

    //this is the add branch.
    if ($id === null) {
        //this refuses a new item when the list is already full.
        if ((int) val("SELECT COUNT(*) FROM $table WHERE shop_id=? AND active=1", [$shopId]) >= MAX_CATALOG_ITEMS) {
            throw new ApiError('This list is full (' . MAX_CATALOG_ITEMS . ' items). Delete one you no longer use first.', 422);
        }
        //this puts the new item at the end of the list: the highest sort order plus one.
        $order = (int) val("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM $table WHERE shop_id=?", [$shopId]);
        //this makes the permanent code, for example s1a2b3c4. random_bytes(4) gives 4 random bytes, and bin2hex turns them into 8 characters.
        $code = CATALOG_KINDS[$kind]['prefix'] . bin2hex(random_bytes(4));
        if ($kind === 'service') {
            q(
                'INSERT INTO shop_services (shop_id, code, name, price, uses_detergent, sort_order) VALUES (?,?,?,?,?,?)',
                [$shopId, $code, $name, $price, $uses, $order]
            );
        } else {
            q(
                'INSERT INTO shop_detergents (shop_id, code, name, price, sort_order) VALUES (?,?,?,?,?)',
                [$shopId, $code, $name, $price, $order]
            );
        }
        //this writes the audit entry with the name and price.
        log_audit($ctx, "$label added", "$name · ₱$price");
    } else {
        //this is the edit branch. It loads the current item, only if it belongs to this shop and is not deleted.
        $old = row("SELECT * FROM $table WHERE id=? AND shop_id=? AND active=1", [$id, $shopId]);
        //this answers 404 when the item is not found or was deleted.
        if (!$old) {
            throw new ApiError("That $word was not found.", 404, 'not_found');
        }
        //this collects readable lines of what changed, for the audit entry.
        $changes = [];
        //this notes a rename.
        if ($old['name'] !== $name) {
            $changes[] = "Renamed {$old['name']} to $name";
        }
        //this notes a price change with the old and the new price.
        if ((int) $old['price'] !== $price) {
            $changes[] = "$name price ₱{$old['price']} to ₱$price";
        }
        //this notes a change of the "uses detergent" setting. It only exists for services.
        if ($kind === 'service' && (int) $old['uses_detergent'] !== $uses) {
            $changes[] = "$name " . ($uses ? 'now uses' : 'no longer uses') . ' detergent';
        }
        //this only writes to the database when something changed, so saving without changes is quiet.
        if ($changes) {
            if ($kind === 'service') {
                q('UPDATE shop_services SET name=?, price=?, uses_detergent=? WHERE id=? AND shop_id=?', [$name, $price, $uses, $id, $shopId]);
            } else {
                q('UPDATE shop_detergents SET name=?, price=? WHERE id=? AND shop_id=?', [$name, $price, $id, $shopId]);
            }
            //this writes all the changes as one audit line.
            log_audit($ctx, "$label edited", implode(' · ', $changes));
        }
    }
    //this marks the shop as having reviewed its prices. This is what prices_configured() reads.
    q('UPDATE shops SET prices_set=1 WHERE id=?', [$shopId]);
    //this returns the fresh catalog, so the screen shows the saved state.
    return ['catalog' => catalog_json(get_catalog($shopId)), 'pricesConfigured' => true];
}

/**
 * deleting hides the item from new orders. past orders keep its name and the price they were made with.
 *
 * rules:
 *  - it is a soft delete (active=0), so old orders can still show the name.
 *  - at least one service must stay active, otherwise no order could be created (409 "last_service"). Detergents can all be deleted.
 */
function catalog_delete(array $ctx, string $kind): array
{
    $table = CATALOG_KINDS[$kind]['table'];
    $label = CATALOG_KINDS[$kind]['label'];
    $shopId = $ctx['shop']['id'];
    //this reads the id of the item to delete.
    $id = in_int(input(), 'id', 1, PHP_INT_MAX, null, $label);
    //this loads the item first, only if it belongs to this shop and is still active.
    $old = row("SELECT * FROM $table WHERE id=? AND shop_id=? AND active=1", [$id, $shopId]);
    //this answers 404 when it is not found.
    if (!$old) {
        throw new ApiError('That ' . strtolower($label) . ' was not found.', 404, 'not_found');
    }
    //this protects the last service. With zero services the order form would have nothing to choose.
    if ($kind === 'service' && (int) val('SELECT COUNT(*) FROM shop_services WHERE shop_id=? AND active=1', [$shopId]) <= 1) {
        throw new ApiError('Keep at least one service so orders can still be created.', 409, 'last_service');
    }
    //this hides the item. Nothing is deleted from the table.
    q("UPDATE $table SET active=0 WHERE id=? AND shop_id=?", [$id, $shopId]);
    q('UPDATE shops SET prices_set=1 WHERE id=?', [$shopId]);
    //this writes the name and price of the item that was hidden.
    log_audit($ctx, "$label deleted", "{$old['name']} · ₱{$old['price']}");
    return ['catalog' => catalog_json(get_catalog($shopId)), 'pricesConfigured' => true];
}

//this and the next three functions are the route handlers for api.php. Each one only calls the shared catalog_save() or catalog_delete() with the right kind, so the two lists behave in exactly the same way.
function api_settings_service_save(array $ctx): array
{
    return catalog_save($ctx, 'service');
}
function api_settings_service_delete(array $ctx): array
{
    return catalog_delete($ctx, 'service');
}
function api_settings_detergent_save(array $ctx): array
{
    return catalog_save($ctx, 'detergent');
}
function api_settings_detergent_delete(array $ctx): array
{
    return catalog_delete($ctx, 'detergent');
}

/* ---------------------------------------------------------- shop color */

//this is the starting theme color (teal), used until the owner publishes a different one. The report chart uses the same color.
const DEFAULT_PRIMARY = '#0E7C86';

/**
 * wcag contrast of white text on this color. 4.5 or more is easy to read.
 *
 * how it works: the hex color is split into red, green and blue, each is converted to its linear light value
 * (the standard sRGB formula), then mixed with the usual weights (0.2126, 0.7152, 0.0722) into one luminance number.
 * The contrast ratio against white (luminance 1) is (1 + 0.05) / (luminance + 0.05).
 * 4.5 is the WCAG AA minimum for normal text.
 */
function contrast_with_white(string $hex): float
{
    //this cuts off the # and turns the six hex digits into one number, with red in the top byte and blue in the bottom byte.
    $v = hexdec(substr($hex, 1));
    //this is a small helper that reads one color channel. The shift tells which one: 16 for red, 8 for green, 0 for blue.
    $ch = static function (int $shift) use ($v): float {
        //this moves the channel to the bottom, keeps 8 bits, and scales it to a value from 0 to 1.
        $x = (($v >> $shift) & 0xFF) / 255;
        //this is the standard sRGB to linear light conversion. Dark values use a straight line, and the rest use a curve (the power of 2.4).
        return $x <= 0.03928 ? $x / 12.92 : (($x + 0.055) / 1.055) ** 2.4;
    };
    //this adds the three channels with the weights that match how bright each color looks to the human eye.
    $lum = 0.2126 * $ch(16) + 0.7152 * $ch(8) + 0.0722 * $ch(0);
    //this is the contrast with white text. A bigger number means easier to read.
    return 1.05 / ($lum + 0.05);
}

//this reads the shop's theme color and how long until another one can be published. auth.me and the settings screen both use it.
function brand_json(string $shopId): array
{
    //this loads the saved color row. It is null when the owner never published one.
    $r = row('SELECT primary_color, published_at FROM shop_branding WHERE shop_id=?', [$shopId]);
    //this is the seconds left in the cooldown. It stays 0 when nothing was ever published.
    $left = 0;
    if ($r) {
        //this is published time plus the cooldown (theme_cooldown_minutes from config.php, default 30, times 60 seconds), minus now. max(0, ...) stops it from going negative.
        $left = max(0, strtotime($r['published_at']) + (int) cfg('theme_cooldown_minutes', 30) * 60 - time());
    }
    return [
        //this uses the saved color, or the default teal when there is none.
        'primary' => $r['primary_color'] ?? DEFAULT_PRIMARY,
        //this is when it was published, or null if never.
        'publishedAt' => $r ? iso($r['published_at']) : null,
        //this lets the screen show how long the owner must wait.
        'cooldownSeconds' => $left,
    ];
}

//this is POST settings.publish_theme. The owner publishes a new theme color for the whole shop.
//this has three checks: a valid hex color, enough contrast with white text, and the cooldown.
function api_settings_publish_theme(array $ctx): array
{
    $in = input();
    $shopId = $ctx['shop']['id'];
    //this reads the color (7 characters, like #0E7C86) and makes it upper case so it is saved in one format.
    $color = strtoupper(in_str($in, 'primary', 7, true, 'Color'));
    //this only accepts exactly a # and six hex digits.
    if (!preg_match('/^#[0-9A-F]{6}$/', $color)) {
        throw new ApiError('Choose a valid color.', 422);
    }
    //this refuses a color that is too light for white text, because the buttons and headers use white text on it.
    if (contrast_with_white($color) < 4.5) {
        throw new ApiError('This color is too light for white text. Pick a darker one.', 422);
    }
    //this reads the seconds still left of the cooldown.
    $left = brand_json($shopId)['cooldownSeconds'];
    //this refuses with 429 and tells how many minutes are left (rounded up). The server enforces it, so the browser cannot skip it.
    if ($left > 0) {
        throw new ApiError('You can publish again in ' . (int) ceil($left / 60) . ' min.', 429, 'cooldown');
    }
    //this saves the color. The first time it inserts, and after that ON DUPLICATE KEY UPDATE changes the same row, so every shop has only one color row.
    q('INSERT INTO shop_branding (shop_id, primary_color, published_at) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE primary_color=VALUES(primary_color), published_at=VALUES(published_at)',
        [$shopId, $color, now_s()]
    );
    //this returns the new color and a fresh cooldown, so the screen starts counting right away.
    return ['brand' => brand_json($shopId)];
}

/* ------------------------------------------------------------------- staff */

//this converts one user row into the shape the app uses. The password hash is never selected or sent.
function staff_json(array $u): array
{
    return [
        'id' => (int) $u['id'],
        'username' => $u['username'],
        'name' => $u['username'], //this uses the username as the display name everywhere in the app
        'email' => $u['email'],
        'role' => $u['role'],
        'roleLabel' => ROLES[$u['role']] ?? $u['role'],
        //this is the short letters for the round avatar.
        'initials' => initials($u['username']),
    ];
}

//this loads everyone of this shop. The owners come first (ORDER BY (role='owner') DESC), then everyone by username.
function staff_list(string $shopId): array
{
    $list = rows("SELECT id, username, email, role FROM users WHERE shop_id=? ORDER BY (role='owner') DESC, username ASC", [$shopId]);
    return array_map('staff_json', $list);
}

//this is GET settings.get. It sends everything the settings screen needs in one call, so the screen opens with a single request.
//ako na bahala sa php pa ayos nung js part
function api_settings_get(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    return [
        'catalog' => catalog_json(get_catalog($shopId)),
        'pricesConfigured' => prices_configured($shopId),
        'staff' => staff_list($shopId),
        'brand' => brand_json($shopId),
    ];
}

//this is POST settings.staff_add. The owner creates a staff account with a temporary password.
function api_settings_staff_add(array $ctx): array
{
    $in = input();
    //this reads the username and checks it against the username rules (the rules live in check_username).
    $username = check_username(in_str($in, 'username', 60, true, 'Username'));
    //this reads the optional email. An empty box gives null, and a typed one is checked.
    $email = check_optional_email(in_str($in, 'email', 190));
    //this reads the temporary password as plain text.
    $password = is_string($in['password'] ?? null) ? $in['password'] : '';
    //this demands at least 8 characters for the temporary password.
    if (strlen($password) < 8) {
        throw new ApiError('Use at least 8 characters for the temporary password.', 422);
    }
    //this checks that no other account already uses this username or email, and gives a friendly error if so.
    ensure_account_free($username, $email);
    //this try is for a race: if two owners add the same username at the same moment, the database stops the second one with a duplicate key error.
    try {
        q(
            //this saves the account with the role staff, and default_password = 1 so the person is reminded to choose their own password. The password is saved as a hash only.
            'INSERT INTO users (shop_id, username, name, email, password_hash, role, default_password) VALUES (?,?,?,?,?,?,1)',
            [$ctx['shop']['id'], $username, $username, $email, password_hash($password, PASSWORD_DEFAULT), 'staff']
        );
    } catch (PDOException $e) {
        //this turns the duplicate key error (code 23000) into a friendly 409.
        if ($e->getCode() === '23000') {
            throw new ApiError('That username or email is already used.', 409);
        }
        throw $e;
    }
    //this writes the audit entry with the username, and the email if there is one.
    log_audit($ctx, 'Staff added', $email === null ? $username : "$username ($email)");
    //this returns the refreshed staff list for the screen.
    return ['staff' => staff_list($ctx['shop']['id'])];
}

/**
 * loads a person of the owner's shop. owners cannot change their own account here (so they cannot lock themselves out).
 *
 * used by the staff update and password reset actions. The owner edits their own account in api_settings_account_update() instead.
 */
function staff_target(array $ctx, array $in): array
{
    //this reads the id of the person to change.
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Person');
    //this loads the person, only if they belong to this owner's shop. A person of another shop looks the same as a missing one.
    $u = row('SELECT id, username, email, role FROM users WHERE id=? AND shop_id=?', [$id, $ctx['shop']['id']]);
    //this answers 404 when there is no such person.
    if (!$u) {
        throw new ApiError('That person was not found.', 404, 'not_found');
    }
    //this blocks changing yourself with a 403. It stops an owner from taking away their own access by accident.
    if ((int) $u['id'] === (int) $ctx['user']['id']) {
        throw new ApiError('You cannot change your own access. Ask another owner.', 403, 'self');
    }
    return $u;
}

//this is POST settings.staff_update. It changes a person's username, email and role (staff, owner or disabled).
function api_settings_staff_update(array $ctx): array
{
    $in = input();
    //this loads the person and runs the safety checks (same shop, not yourself).
    $u = staff_target($ctx, $in);
    //this is the partial update rule: a field that is not sent stays as it is. An email that is sent empty removes the email.
    //this only changes the username when the key was sent. array_key_exists is used instead of isset, so an empty value still counts as sent.
    $username = array_key_exists('username', $in) ? check_username(in_str($in, 'username', 60, true, 'Username')) : $u['username'];
    //this does the same for the email. Sending an empty email removes it.
    $email = array_key_exists('email', $in) ? check_optional_email(in_str($in, 'email', 190)) : $u['email'];
    //this reads the role. disabled is how an account is switched off without deleting it, so its history stays.
    $role = in_enum($in, 'role', ['staff', 'owner', 'disabled']);
    //this checks no other account has this username or email. The third value leaves this person out of the check.
    ensure_account_free($username, $email, (int) $u['id']);
    //this try is for the duplicate key race, like in staff_add.
    try {
        //this saves the changes. The name column copies the username.
        q('UPDATE users SET username=?, name=?, email=?, role=? WHERE id=?', [$username, $username, $email, $role, $u['id']]);
    } catch (PDOException $e) {
        //this turns a duplicate key error into a friendly 409.
        if ($e->getCode() === '23000') {
            throw new ApiError('That username or email is already used.', 409);
        }
        throw $e;
    }
    //this writes a separate audit entry when the access (role) changed, using the readable role names.
    if ($u['role'] !== $role) {
        log_audit($ctx, 'Access changed', "{$u['username']}: " . ROLES[$u['role']] . ' to ' . ROLES[$role]);
    }
    //this collects the other changes for one audit entry. The email is only noted as "email changed", so the address does not go into the log.
    $changes = [];
    if ($u['username'] !== $username) {
        $changes[] = "username {$u['username']} to $username";
    }
    if (($u['email'] ?? '') !== ($email ?? '')) {
        $changes[] = 'email changed';
    }
    //this writes the audit entry only if something changed.
    if ($changes) {
        log_audit($ctx, 'Staff updated', 'Changed ' . implode(', ', $changes));
    }
    return ['staff' => staff_list($ctx['shop']['id'])];
}

/**
 * the web version has no email sending, so the owner gets a temporary password to hand over.
 *
 * rules:
 *  - the temporary password is made of 10 random characters from a list that leaves out look-alike characters (no i, l, o, 0, 1),
 *    plus one digit from 2 to 9, so it always has at least one number.
 *  - it is made with random_int(), which is safe for secrets.
 *  - only the hash is saved. default_password is set to 1 so the person is reminded to change it.
 *  - the plain password is returned once in this reply, and it is not written to the audit log.
 */
function api_settings_staff_reset_password(array $ctx): array
{
    //this loads the person and runs the safety checks (same shop, not yourself).
    $u = staff_target($ctx, input());
    //this is the list of allowed characters. It skips letters and digits that look alike, so the password is easy to read out loud and type.
    $alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
    $temp = '';
    //this picks 10 random characters, one at a time.
    for ($i = 0; $i < 10; $i++) {
        $temp .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    $temp .= random_int(2, 9); //this makes sure there is always at least one number
    //this saves the hash of the new temporary password and turns the change-your-password reminder on.
    q('UPDATE users SET password_hash=?, default_password=1 WHERE id=?', [password_hash($temp, PASSWORD_DEFAULT), $u['id']]);
    //this writes who was reset, but not the password.
    log_audit($ctx, 'Password reset', "Reset the password for {$u['username']}");
    //this shows the password to the owner once, so it can be handed over. It is not stored in a readable form anywhere.
    return ['temporaryPassword' => $temp, 'name' => $u['username']];
}

/* --------------------------------------------------------------- shop name */

//this is POST settings.shop_rename. The owner renames the shop. It changes the display name only, not the shop id.
function api_settings_shop_rename(array $ctx): array
{
    //this reads the new name (required, 120 characters max).
    $raw = in_str(input(), 'name', 120, true, 'Shop name');
    //this cleans the name the same way as the catalog names: one space for any run of whitespace, then trim.
    $name = trim(preg_replace('/\s+/u', ' ', $raw) ?? $raw);
    //this is the current name, from the session context.
    $old = $ctx['shop']['name'];
    //this only saves when the name really changed.
    if ($name !== $old) {
        q('UPDATE shops SET name=? WHERE id=?', [$name, $ctx['shop']['id']]);
        //this writes the old and new name, shortened to 500 characters with cut().
        log_audit($ctx, 'Shop renamed', cut("$old to $name", 500));
    }
    //this reads the shop from the database again and returns it, so the screen shows what is stored.
    return ['shop' => shop_json(shop_row($ctx['shop']['id']))];
}

/* ----------------------------------------------------------- owner account */

/**
 * the owner changes their own username, email (optional) and, if they want, password. the current password
 * is always required, because the username and email are what they sign in with.
 *
 * how the update is built: the sql is made from two lists that must stay in the same order.
 * $sets holds the column parts (username=?, name=?, email=?, and password_hash=? when a new password is given) and $params holds their values.
 * default_password=0 has no ? so it has no value in $params. The id for the WHERE part is added last.
 */
function api_settings_account_update(array $ctx): array
{
    $in = input();
    //this is the signed-in owner. Everything here is about this one account, taken from the session.
    $uid = (int) $ctx['user']['id'];
    //this reads the current password as plain text.
    $current = is_string($in['currentPassword'] ?? null) ? $in['currentPassword'] : '';
    //this loads the stored hash.
    $hash = (string) val('SELECT password_hash FROM users WHERE id=?', [$uid]);
    //this demands the current password first, even for changing only the email.
    if ($current === '' || !password_verify($current, $hash)) {
        throw new ApiError('Your current password is not correct.', 422, 'wrong_password');
    }
    //this reads and checks the new username.
    $username = check_username(in_str($in, 'username', 60, true, 'Username'));
    //this reads and checks the optional email.
    $email = check_optional_email(in_str($in, 'email', 190));
    //this checks no other account has this username or email. The third value leaves this account out.
    ensure_account_free($username, $email, $uid);
    //this reads the new password. An empty value means the password is not being changed.
    $new = is_string($in['newPassword'] ?? null) ? $in['newPassword'] : '';

    //this collects the names of what changed, for the audit entry.
    $changes = [];
    //this starts the sql parts list. The username, the name column (a copy of the username) and the email are always saved.
    $sets = ['username=?', 'name=?', 'email=?'];
    //this holds the values for the ? in $sets, in the same order.
    $params = [$username, $username, $email];
    //this notes a username change, comparing with the current one from the session.
    if ($username !== $ctx['user']['username']) {
        $changes[] = 'username';
    }
    //this notes an email change. The ?? '' makes null and empty text count as the same.
    if (($email ?? '') !== ($ctx['user']['email'] ?? '')) {
        $changes[] = 'email';
    }
    //this is the optional password change.
    if ($new !== '') {
        //this checks the new password against the password rules.
        check_new_password($new);
        if ($new === $current) {
            throw new ApiError('Choose a password that is different from the current one.', 422);
        }
        //this adds the hash column and its value together, so the two lists stay in step.
        $sets[] = 'password_hash=?';
        $params[] = password_hash($new, PASSWORD_DEFAULT);
        //this switches off the default password reminder. It has no placeholder, so nothing is added to $params.
        $sets[] = 'default_password=0';
        $changes[] = 'password';
    }
    //this only touches the database when something changed.
    if ($changes) {
        //this adds the id for the WHERE id=? at the end of the sql.
        $params[] = $uid;
        //this try is for the duplicate key race, like in staff_add.
        try {
            //this builds the update from the parts list. This is safe because the parts are fixed text written in this function, and the values are bound.
            q('UPDATE users SET ' . implode(', ', $sets) . ' WHERE id=?', $params);
        } catch (PDOException $e) {
            //this turns a duplicate key error into a friendly 409.
            if ($e->getCode() === '23000') {
                throw new ApiError('That username or email is already used.', 409);
            }
            throw $e;
        }
        //this writes what the owner changed (only the names, like username or password, never the values).
        log_audit($ctx, 'Account updated', 'Owner changed ' . implode(', ', $changes));
        //this only renews the session when the password changed.
        if ($new !== '') {
            session_regenerate_id(true); //this gives a fresh session id after a credential change (true also deletes the old one)
        }
    }
    //this loads the account again and returns it, so the screen shows the saved values.
    return ['user' => user_json(load_user($uid))];
}
?>