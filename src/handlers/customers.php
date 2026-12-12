<?php
declare(strict_types=1);

/**
 * handlers/customers.php: the customer list and the customer detail actions.
 *
 * routes handled here:
 *  - customers.list    GET   owner or staff, the 300 most recent customers
 *  - customers.find    GET   owner or staff, one customer by phone (used by the order form)
 *  - customers.orders  GET   owner or staff, the orders of one customer
 *  - customers.update  POST  owner or staff, changes name, address and notes
 *  - customers.delete  POST  owner only
 *
 * rules:
 *  - a customer is identified by customer_key, which is built from the phone number by phone_key(). The phone cannot be edited here because it is the key.
 *  - every query is limited to the signed-in account's shop, taken from the session.
 *  - customer rows are created automatically by api_orders_create() in orders.php, there is no "add customer" action.
 */

//this converts one customers row into the shape the app uses. It keeps the field names in camelCase and casts the count to int.
function customer_json(array $c): array
{
    //ako na bahala sa php pa ayos nung js part
    //this means the js reads these exact keys (key, name, phone, address, notes, orderCount, lastOrderAt).
    return [
        'key' => $c['customer_key'],
        'name' => $c['name'],
        'phone' => $c['phone'],
        'address' => $c['address'],
        'notes' => $c['notes'],
        //this is how many orders this customer made. orders.php adds one every time an order is created for this phone.
        'orderCount' => (int) $c['order_count'],
        //this is the time of the latest order in iso text. The list is sorted by it.
        'lastOrderAt' => iso($c['last_order_at']),
    ];
}

//this is GET customers.list. It sends the customer list for the customers screen.
function api_customers_list(array $ctx): array
{
    //this loads this shop's customers, most recent order first and then by name A to Z. LIMIT 300 keeps the reply small, so older customers are found through customers.find instead.
    $list = rows('SELECT * FROM customers WHERE shop_id=? ORDER BY last_order_at DESC, name ASC LIMIT 300', [$ctx['shop']['id']]);
    //this converts every row with customer_json (passing the function name as text is the short way to use it in array_map).
    return ['customers' => array_map('customer_json', $list)];
}

/**
 * used by the order form to fill in a returning customer's name and address.
 *
 * route: GET customers.find with ?key=<phone>. Always answers 200. When nobody matches, "customer" is null,
 * and that is a normal answer (a new customer), not an error.
 */
function api_customers_find(array $ctx): array
{
    //this reads the phone from the address and turns it into the customer key. phone_key() gives the same key for different ways of typing the same number, so 0917 and +63917 find the same person.
    //this is not required (no true flag), so an empty box simply gives an empty key.
    $key = phone_key(in_str($_GET, 'key', 40));
    //this skips the database when the key is empty, and otherwise looks up this shop's customer with that key.
    $c = $key === '' ? null : row('SELECT * FROM customers WHERE shop_id=? AND customer_key=?', [$ctx['shop']['id'], $key]);
    //this returns the customer, or null when there is none.
    return ['customer' => $c ? customer_json($c) : null];
}

//this is GET customers.orders. It lists the past orders of one customer for the customer detail screen.
function api_customers_orders(array $ctx): array
{
    //this is the shop of the signed-in account. Every query below uses it, so one shop can never read another shop's customers.
    $shopId = $ctx['shop']['id'];
    //this reads the key like before, but here it is required, so a missing key is a clear error.
    $key = phone_key(in_str($_GET, 'key', 40, true, 'Customer'));
    //this loads the customer's orders, newest first, up to 200. cancelled=0 hides cancelled orders from this history.
    $list = rows('SELECT * FROM orders WHERE shop_id=? AND customer_key=? AND cancelled=0 ORDER BY created_at DESC, id DESC LIMIT 200', [$shopId, $key]);
    //this loads the shop's catalog because order_json() needs it to show service and detergent names and to work out prices for old orders.
    $cat = get_catalog($shopId);
    //this converts every order with order_json(). The catalog is loaded once above, and the static fn picks up $cat by itself, so no extra query is made per order.
    return ['orders' => array_map(static fn(array $r) => order_json($r, $cat), $list)];
}

//this is POST customers.update. Staff and owner can both fix a customer's details.
function api_customers_update(array $ctx): array
{
    //this reads the request body (the decoded json).
    $in = input();
    $shopId = $ctx['shop']['id'];
    //this identifies which customer to change. The phone is the key, so this action can never change the phone itself.
    $key = phone_key(in_str($in, 'key', 40, true, 'Customer'));
    //this loads the current row. It is limited to this shop and this key.
    $c = row('SELECT * FROM customers WHERE shop_id=? AND customer_key=?', [$shopId, $key]);
    //this answers 404 when the customer does not exist, for example when someone else deleted it a moment ago.
    if (!$c) {
        throw new ApiError('That customer was not found.', 404, 'not_found');
    }
    //this reads the new name. It is not required here, but it is limited to 120 characters.
    $name = in_str($in, 'name', 120);
    //this keeps the old name when the box was left empty, so a customer can never end up without a name.
    $name = $name === '' ? $c['name'] : $name;
    //this reads the address (255 characters max). An empty value is allowed and clears the address.
    $address = in_str($in, 'address', 255);
    //this reads the notes (1000 characters max). An empty value clears them.
    $notes = in_str($in, 'notes', 1000);
    //this saves the three editable fields. The where part has both shop_id and customer_key, so only this shop's customer is touched.
    q('UPDATE customers SET name=?, address=?, notes=? WHERE shop_id=? AND customer_key=?', [$name, $address, $notes, $shopId, $key]);
    //this records the change in the audit log with the person who made it.
    log_audit($ctx, 'Customer updated', "Updated details for $name");
    //this reloads the row after saving and returns it, so the screen shows exactly what is stored.
    return ['customer' => customer_json(row('SELECT * FROM customers WHERE shop_id=? AND customer_key=?', [$shopId, $key]))];
}

/**
 * removes a customer from the list. their past orders stay, because reports, claim slips and the audit
 * log need them, and each order keeps the name and number it was made with.
 *
 * route: POST customers.delete, owner only (blocked for staff in the route table of api.php).
 *
 * note: if the same phone number orders again later, api_orders_create() creates the customer again from scratch,
 * with an order count of 1.
 */
function api_customers_delete(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    //this reads the customer key from the request. It is required.
    $key = phone_key(in_str(input(), 'key', 40, true, 'Customer'));
    //this loads the row first, so a missing customer gives a clear 404, and so the name is known for the audit text.
    $c = row('SELECT * FROM customers WHERE shop_id=? AND customer_key=?', [$shopId, $key]);
    //this answers 404 when the customer is not found.
    if (!$c) {
        throw new ApiError('That customer was not found.', 404, 'not_found');
    }
    //this removes only the customers row (a real delete). The orders table is not touched.
    q('DELETE FROM customers WHERE shop_id=? AND customer_key=?', [$shopId, $key]);
    //this keeps a trace of who deleted which customer, since the row itself is gone now.
    log_audit($ctx, 'Customer deleted', "Deleted {$c['name']} from the customer list");
    return ['ok' => true];
}
?>