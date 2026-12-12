<?php
declare(strict_types=1);

//this turns on strict typing for this file only, so a wrong type passed to a function throws an error instead of being silently converted.
//this has to stay the first statement after the opening tag, php refuses declare(strict_types) anywhere else.

//this loads the shared setup code (config, database access and helpers). The functions used below, like cfg() and json_out(), are defined in the src folder.
require __DIR__ . '/src/bootstrap.php';
//this loads the sign-in and session code: start_session(), csrf_check() and require_user() all come from here.
require __DIR__ . '/src/auth.php';
//this loads one handler file per feature group from src/handlers. Each file defines the functions for its group, named api_<group>_<name>, for example api_orders_list inside orders.php.
//this list has to contain every group that appears in the route table below. If a group is missing here, the route exists but its function does not, and the call crashes.
foreach (['auth', 'settings', 'orders', 'customers', 'expenses', 'reports', 'audit', 'control'] as $file) {
    require __DIR__ . "/src/handlers/$file.php";
}

/**
 * ROUTE TABLE: the one place that decides which actions exist and who may call them.
 *
 * How a request looks:
 *  - the javascript calls api.php?a=<group>.<name>, for example api.php?a=orders.list
 *  - the part after "a=" is the action, and it must be a key in the table below
 *
 * Each entry is:   action => [http method, who may call it]
 *   public   anyone, no sign in needed
 *   session  any signed-in account
 *   user     owner or staff
 *   owner    owner only
 *
 * Rules that come from this table:
 *  - an action that is not listed is rejected with 404, so nothing can be called by guessing a function name.
 *  - GET is for reading data, POST is for anything that changes data. Using the wrong method is rejected with 405.
 *  - every POST must also carry a valid csrf token (checked further down in the try block).
 *  - owner only actions (money, staff, prices, reports, settings) are blocked for staff accounts on the server, not just hidden in the interface.
 *  - to add a new action: add a line here, then write the function api_<group>_<name> in the matching handler file.
 */
$routes = [
    //this group is about signing in and out. auth.me tells the page who is signed in, so any signed-in account may call it, even a blocked one (it then answers with a message that explains the block).
    'auth.me' => ['GET', 'session'],
    //this checks the username and password and starts the session. It is public because the person is not signed in yet.
    'auth.login' => ['POST', 'public'],
    //this is the first-run setup that creates the shop and the owner account. It is public because no account exists yet.
    'auth.setup' => ['POST', 'public'],
    //this ends the session. It is public on purpose so logging out never fails when the session has already expired.
    'auth.logout' => ['POST', 'public'],
    //this lets a signed-in owner or staff member change their own password.
    'auth.change_password' => ['POST', 'user'],

    //this group is the laundry orders. Staff need all of them to do daily work, so owner and staff may both call them.
    //this reads the list of orders and one single order.
    'orders.list' => ['GET', 'user'],
    'orders.get' => ['GET', 'user'],
    //this writes: creates a new order, edits an order, sets it to a chosen status (for example received or ready), records a payment, or cancels it (the record stays).
    'orders.create' => ['POST', 'user'],
    'orders.update' => ['POST', 'user'],
    'orders.status' => ['POST', 'user'],
    'orders.pay' => ['POST', 'user'],
    'orders.cancel' => ['POST', 'user'],

    //this group is the customer records. Staff can look up and fix a customer, but only the owner may delete one.
    'customers.list' => ['GET', 'user'],
    'customers.find' => ['GET', 'user'],
    'customers.orders' => ['GET', 'user'],
    'customers.update' => ['POST', 'user'],
    'customers.delete' => ['POST', 'owner'],

    //this group is the expenses. All of it is owner only because it is shop money, and staff never see or change it.
    //this reads the expenses of one day.
    'expenses.day' => ['GET', 'owner'],
    //this adds, edits and deletes an expense. The delete is a real delete that sends the removed expense back, and restore puts it back with the same id and time, which is how the app offers undo.
    'expenses.add' => ['POST', 'owner'],
    'expenses.update' => ['POST', 'owner'],
    'expenses.delete' => ['POST', 'owner'],
    'expenses.restore' => ['POST', 'owner'],

    //this group is the reports, owner only. range gives the numbers for a date range (31 days at most) and export downloads the same numbers as a csv file.
    //this is separate from report_print.php, which builds the printable page.
    'reports.range' => ['GET', 'owner'],
    'reports.export' => ['GET', 'owner'],

    //this reads the audit log (the record of who did what) for one day. Owner only so staff cannot see or change the trail.
    'audit.day' => ['GET', 'owner'],

    //this is for the temporary control panel on the sign-in page. it works without signing in. meant for testing.
    //this is the dangerous part of the table: control.reset wipes the whole database and anyone who can open login.php can call these three.
    //this means they must be deleted, or locked behind the owner level, before any real shop uses the system.
    //this is also not protected by the csrf check, because login.php hands a token to every visitor, signed in or not.
    'control.info' => ['POST', 'public'],
    'control.rename' => ['POST', 'public'],
    'control.reset' => ['POST', 'public'],

    //this group is the shop settings, owner only. get loads everything the settings screen needs in one call.
    'settings.get' => ['GET', 'owner'],
    //this saves or deletes a service (a wash type with its price). Delete only hides the item, and a price change only affects new orders, because old orders keep the price they were made with.
    'settings.service_save' => ['POST', 'owner'],
    'settings.service_delete' => ['POST', 'owner'],
    //this saves or deletes a shop detergent (the one that costs extra when a customer does not bring their own).
    'settings.detergent_save' => ['POST', 'owner'],
    'settings.detergent_delete' => ['POST', 'owner'],
    //this edits the owner's own account details and renames the shop.
    'settings.account_update' => ['POST', 'owner'],
    'settings.shop_rename' => ['POST', 'owner'],
    //this publishes a new theme color. The server enforces the cooldown from theme_cooldown_minutes in config.php.
    'settings.publish_theme' => ['POST', 'owner'],
    //this manages the staff accounts: add one, change one, or reset a staff password. Only the owner can do this.
    'settings.staff_add' => ['POST', 'owner'],
    'settings.staff_update' => ['POST', 'owner'],
    'settings.staff_reset_password' => ['POST', 'owner'],
];

//this tells the browser the reply is json in utf-8. It is sent before the try block so even error replies come out as json.
header('Content-Type: application/json; charset=utf-8');
//this stops the browser from guessing the content type, so the json can never be treated as html or a script.
header('X-Content-Type-Options: nosniff');
//this stops anything from caching api replies. The data changes all day (orders, money), and private data should not sit in a cache.
header('Cache-Control: no-store');

//this is the request pipeline. Every step either passes or throws an error, and the catch blocks at the bottom turn any error into a json reply.
try {
    //this reads the action name from the address, like api.php?a=orders.list. An empty string means the parameter was missing.
    $action = $_GET['a'] ?? '';
    //this rejects anything that is not a listed action. is_string() also blocks tricks like a[]=x, which would make $action an array.
    //this returns 404 with the code "unknown". The javascript can read that code and decide what to show.
    if (!is_string($action) || !isset($routes[$action])) {
        throw new ApiError('Unknown action.', 404, 'unknown');
    }
    //this unpacks the route entry into two variables: the required http method and the access level.
    [$method, $level] = $routes[$action];
    //this rejects the wrong http method, for example a GET sent to an action that changes data. Returns 405.
    if ($_SERVER['REQUEST_METHOD'] !== $method) {
        throw new ApiError('Method not allowed.', 405, 'method');
    }
    //this starts the php session only after the action and method are valid, so junk requests do not create sessions.
    start_session();
    //this checks the csrf token on every POST, before the sign-in check. A forged request is stopped here, even if the person is signed in.
    if ($method === 'POST') {
        csrf_check();
    }
    //this works out who is calling. Public actions get no context (null). Every other level goes through require_user(), which throws if the person is not allowed.
    //this is why staff cannot reach an owner only action even if they call the url by hand.
    $ctx = $level === 'public' ? null : require_user($level);
    //this builds the handler function name from the action: orders.list becomes api_orders_list.
    //this is safe because $action was already checked against the route table, so only known functions can ever be called.
    $handler = 'api_' . str_replace('.', '_', $action);
    //this runs the handler and sends back what it returns. Handlers receive the context (or null) and return a plain php array, json_out turns it into json.
    json_out($handler($ctx));
} catch (ApiError $e) {
    //this handles the errors we throw on purpose (wrong password, not allowed, validation). They carry a safe message, an http status and a short code.
    //ako na bahala sa php pa ayos nung js part
    //this json shape is what the javascript reads, so the two keys "error" and "code" must keep their names or the interface stops showing messages.
    json_out(['error' => $e->getMessage(), 'code' => $e->errCode], $e->status);
} catch (Throwable $e) {
    //this handles everything unexpected, like a database crash or a bug. The full error goes to the php error log for the developer.
    error_log('LaundryTrack API error: ' . $e);
    //this answers with status 500. The real message is only shown when debug is true in config.php, otherwise a generic line is used so nothing leaks.
    json_out([
        'error' => cfg('debug') ? $e->getMessage() : 'Something went wrong on the server. Try again.',
        'code' => 'server',
    ], 500);
}
?>