<?php
/**
 * LaundryTrack (XAMPP edition): settings.
 *
 * What this file is:
 *  - a plain php file that returns one big array. Whatever code calls cfg('some_key') reads its value from this array.
 *  - it replaces config.dart and the Firebase connection from the Flutter version.
 *
 * Rules for editing it:
 *  - keep the "return [ ... ];" shape. Do not change it into loose variables or the settings will not load.
 *  - every value is a string, a number, true/false, or a nested array (like 'db').
 *  - each line must end with a comma, and every quote must be closed, otherwise every page shows a blank error.
 *  - the values marked "development only" must be changed before a real shop uses the system.
 *  - shop_location, unclaimed_days and tracking_base_url are sent to the browser by auth.me, so never put secrets in them.
 *  - after saving, just refresh the browser. There is no build step. If nothing changes, restart Apache from XAMPP.
 */
return [
    //this block is the database connection. The values below are the factory defaults of XAMPP's MySQL/MariaDB.
    //this works out of the box on a fresh XAMPP install, which is why the user is "root" with an empty password.
    //this is only safe on a local laptop or a test machine. A real server needs its own database user with a password.
    'db' => [
        //this is the address of the database server. 127.0.0.1 means the same computer that runs Apache.
        'host' => '127.0.0.1',
        //this is the MySQL port. 3306 is the default, only change it if the XAMPP control panel shows a different one.
        'port' => 3306,
        //this is the database name. The login page says the database is created automatically, so you do not make it by hand.
        'name' => 'laundrytrack',
        //this is the database username. "root" is XAMPP's default admin user.
        'user' => 'root',
        //this is the database password. XAMPP ships with an empty one, so leave it as '' for local testing.
        'pass' => '',
    ],

    //this is the shop's name rule: it is NOT set here. The owner types it on the first-run setup screen and it is saved in the database.
    //this means there is no hardcoded shop name anywhere in the code anymore.
    //this optional line of text is shown under the shop name on the login page, for example 'tarlac, philippines'. Leave it '' to hide it.
    'shop_location' => '', //this is the optional value, shown under the shop name, e.g. 'tarlac, philippines'

    //this is for old accounts that were saved with a fake email ending, like owner@laundrytrack.local.
    //this makes the sign-in code read such a login as just the plain username (owner), so old accounts still work.
    //this does not add anything to what people type. Today people sign in with their username or their email exactly as typed.
    'login_domain' => 'laundrytrack.local',

    //this is the account that the one-time setup button on the login screen creates for the owner. auth.setup in handlers/auth.php reads both values.
    //this is development only. The default password is public knowledge now, so the app asks the owner to change it after the first sign in.
    'default_owner_username' => 'owner',
    'default_owner_password' => 'owner123',

    //this is the start of the link that claim slips show for tracking an order.
    //this is only a placeholder from the Firebase version. Order tracking pages are not part of this web version yet,
    //this means the slip can print the tracking code, but the link itself does not open a working page.
    'tracking_base_url' => 'https://example.web.app/t/',

    //this is the cooldown for theme colors. A shop can publish a new theme color at most once every this many minutes.
    //this is checked on the server in api_settings_publish_theme() (handlers/settings.php), so the browser cannot skip it.
    'theme_cooldown_minutes' => 30,

    //this is the age limit for ready orders. A ready order older than this many days is listed as "unclaimed laundry".
    //this is counted in whole days (the sql compares with TIMESTAMPDIFF), so 3 means an order that has been ready for at least three whole days. api_orders_list in handlers/orders.php reads it.
    'unclaimed_days' => 3,

    //this is the time zone used for dates, daily totals and report timestamps. Asia/Manila is Philippine time (PHT).
    //this matters because "today" decides which orders and expenses belong to the day, so a wrong zone moves money to the wrong day.
    'timezone' => 'Asia/Manila',

    //this controls how errors are shown. true shows the real error message in api responses and on the login page.
    //this is handy while building, but it can leak table names and file paths. Set it to false for real use.
    //this is easy to forget, so check it again before the thesis demo.
    'debug' => true,
];
?>