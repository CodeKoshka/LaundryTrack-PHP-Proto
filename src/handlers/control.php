<?php
declare(strict_types=1);

/**
 * handlers/control.php: the temporary control panel on the sign-in page (routes control.info, control.rename, control.reset).
 *
 * WARNING: none of these routes need a sign in. Anyone who can open login.php can rename the shop or wipe the whole database.
 * That is acceptable for a prototype and a demo on a local XAMPP, and for nothing else.
 *
 * before real use:
 *  - delete this file and remove it from the list in api.php,
 *  - remove the three control.* lines from the route table in api.php,
 *  - remove the control panel button and card from login.php (and its code in login.js).
 */

//this is the original note: this is the temporary control panel on the sign-in page. It works without signing in because this is a prototype and demo.
//this is also the original reminder: remove this file, its routes in api.php and the link in login.php before real use.

//this is POST control.info. It lets the panel show the current shop name in its text box.
//this reads the oldest shop, because the prototype has only one shop per database.
function api_control_info(?array $ctx): array
{
    //this takes the first shop (oldest by created_at). row() gives back one row, or null when the shops table is empty.
    $shop = row('SELECT name FROM shops ORDER BY created_at ASC LIMIT 1');
    //this answers with the name, or with null when there is no shop yet. The panel uses null to show "There is no shop yet" in place of the rename form.
    return ['shop' => $shop ? ['name' => $shop['name']] : null];
}

//this is POST control.rename. It changes the display name of the shop and nothing else (the shop id stays the same).
function api_control_rename(?array $ctx): array
{
    //this reads the new name. It is required and limited to 120 characters.
    $raw = in_str(input(), 'name', 120, true, 'Shop name');
    //this cleans the name: any run of spaces, tabs or new lines (the u flag makes it unicode safe) becomes one single space, then the ends are trimmed.
    //this uses ?? $raw because preg_replace() gives back null when it fails (for example on broken utf-8), and then the untouched text is used instead.
    $name = trim(preg_replace('/\s+/u', ' ', $raw) ?? $raw);
    //this loads the one shop so it can be renamed. This needs the id too, so it selects id and name.
    $shop = row('SELECT id, name FROM shops ORDER BY created_at ASC LIMIT 1');
    //this refuses with 409 when there is no shop yet, because there is nothing to rename. The person has to run the setup first.
    if (!$shop) {
        throw new ApiError('There is no shop yet. Set one up on the sign-in page first.', 409, 'no_shop');
    }
    //this only writes when the name really changed. Saving the same name again does nothing and leaves no audit entry.
    if ($name !== $shop['name']) {
        //this saves the new name.
        q('UPDATE shops SET name=? WHERE id=?', [$name, $shop['id']]);
        //this writes the audit entry by hand with a plain insert, because there is no signed-in user here for log_audit() to use.
        //this records who as "Control panel" with the role "system", so it is clear in the audit screen that it was not a person.
        //this shortens the "old to new" text to 500 characters with cut(), which is the size of the details column.
        q(
            'INSERT INTO audit_log (shop_id, at, by_name, by_role, action, details) VALUES (?,?,?,?,?,?)',
            [$shop['id'], now_s(), 'Control panel', 'system', 'Shop renamed', cut("{$shop['name']} to $name", 500)]
        );
    }
    //this returns the cleaned name that was saved, so the panel can show exactly what is stored.
    return ['shop' => ['name' => $name]];
}

//this is the original note: it deletes every table of the app and builds them again, empty. The app then shows its first-run setup.
//this is the dangerous function. It is only called from api_control_reset() below, after the typed confirmation was checked.
function wipe_database(): void
{
    //this gets the list of the app's own table names. It is read from database/schema.sql, so the list always matches the real schema.
    $tables = schema_tables();
    //this is a safety stop. If the schema file could not be read, the list is empty and nothing is deleted, because the app could not be rebuilt afterwards.
    if (!$tables) {
        throw new ApiError('database/schema.sql could not be read, so nothing was deleted.', 500, 'no_schema');
    }
    //this gets the shared database connection (a PDO object).
    $pdo = db();
    //this switches off the foreign key checks for this connection, so tables can be dropped in any order even though they point at each other.
    $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
    //this try with finally below guarantees the checks are switched back on, even if one drop fails halfway.
    try {
        //this drops the tables one by one. Table names cannot be sent as ? parameters, so the name is put in the sql text. That is safe here because every name comes from schema.sql, never from the request.
        foreach ($tables as $table) {
            $pdo->exec("DROP TABLE IF EXISTS `$table`"); //this only drops tables listed in schema.sql, never anything else in the database
        }
        //this part always runs, whether the drops worked or not.
    } finally {
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
    }
    //this builds all the tables again, empty. Because there is no shop in them, login.php shows the first-run setup card again.
    ensure_schema($pdo);
}

//this is POST control.reset. It wipes the whole database and has no sign in check, so see the warning at the top of this file.
function api_control_reset(?array $ctx): array
{
    //this is the server side confirmation. The body must contain confirm = RESET in capital letters, or it is refused with 422. The browser also keeps the button disabled until RESET is typed, but this check is the one that counts.
    if ((input()['confirm'] ?? '') !== 'RESET') {
        throw new ApiError('Type RESET to confirm.', 422, 'confirm');
    }
    //this does the wipe. If it fails, it throws an ApiError or an exception and api.php answers with an error instead of ok.
    wipe_database();
    return ['ok' => true];
}
?>