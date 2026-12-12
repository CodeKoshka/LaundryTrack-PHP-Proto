<?php
declare(strict_types=1);

/**
 * handlers/orders.php: laundry orders, the heart of the app.
 *
 * routes handled here (owner or staff):
 *  - orders.list    GET   today's orders, or the unpaid tab, or the unclaimed tab
 *  - orders.get     GET   one order with its history
 *  - orders.create  POST
 *  - orders.update  POST  edits the details of an order
 *  - orders.status  POST  sets the status
 *  - orders.pay     POST  records a payment
 *  - orders.cancel  POST  cancels (the record stays)
 *
 * rules:
 *  - prices never come from the browser. The server works out the total from the shop's catalog.
 *  - the price of an order is saved on the order (service_amount, detergent_amount, total), so later price changes only affect new orders.
 *  - changes that touch an order run inside a transaction with the row locked (FOR UPDATE), so two people editing at once cannot overwrite each other.
 *  - a cancelled order cannot be edited, paid or given a new status, and it is left out of lists, customer history and reports.
 *  - every change is written to the audit log with log_audit().
 *  - every query is limited to the signed-in account's shop id.
 */

//this is the biggest amount of money accepted anywhere, in whole pesos (10 million). It is used here and in expenses.php, so a typo like an extra zero cannot create a crazy value.
const MAX_MONEY = 10000000;

/* ----------------------------------------------------------- serializing */

/**
 * an order row as the app sees it. old orders without saved amounts fall back to the current prices. $cat is the shop's catalog.
 *
 * optional parts: readySince is only added when the row has a ready_since column (the list queries make one),
 * and history is only added when the caller passes the history rows (orders.get and the order actions do).
 */
function order_json(array $r, array $cat, ?array $history = null): array
{
    //this reads the numbers as ints, since the database driver gives them back as text.
    $total = (int) $r['total'];
    $paid = (int) $r['amount_paid'];
    //this is the detergent part of the price. A saved amount is used when it exists. Older orders have none, so the current catalog price is looked up instead (and 0 for own detergent or none).
    $detergentCharge = $r['detergent_amount'] !== null
        ? (int) $r['detergent_amount']
        : (int) (find_detergent($cat, $r['detergent'], false)['price'] ?? 0);
    //this is the service part of the price: the saved amount, or the total minus the detergent for older orders.
    $serviceCharge = $r['service_amount'] !== null ? (int) $r['service_amount'] : $total - $detergentCharge;
    //ako na bahala sa php pa ayos nung js part
    //this means the js reads these exact keys, so a rename here breaks the order screens. They are camelCase while the database columns are snake_case.
    $o = [
        'id' => (int) $r['id'],
        //this is the visible order number, like 1001. It is null when an order has no number, and the screens then show it as New.
        'number' => $r['number'] === null ? null : (int) $r['number'],
        'customerName' => $r['customer_name'],
        'customerPhone' => $r['customer_phone'],
        'service' => $r['service'],
        'detergent' => $r['detergent'],
        //this is the readable service and detergent name, taken from the catalog even if the item was deleted later (old orders still need their names). It falls back to the code.
        'serviceName' => service_label($cat, $r['service']),
        'detergentName' => detergent_label($cat, $r['detergent']),
        //this is the price of the order, as it was worked out when the order was made.
        'total' => $total,
        'amountPaid' => $paid,
        //this is what is still to pay. It never goes below 0, even if the customer paid more than the total.
        'balance' => max(0, $total - $paid),
        //this is true when the amount paid reaches the total.
        'paidInFull' => $paid >= $total,
        'serviceCharge' => $serviceCharge,
        'detergentCharge' => $detergentCharge,
        //this is delivery or pickup. The address is only used for delivery.
        'fulfillment' => $r['fulfillment'],
        'address' => $r['address'],
        //this is the planned pickup or delivery time, in iso text.
        'scheduledAt' => iso($r['scheduled_at']),
        //this is the current status (a key of the STATUSES list, for example received or ready).
        'status' => $r['status'],
        'createdAt' => iso($r['created_at']),
        //this is who created the order, kept as text with the role at that time.
        'createdByName' => $r['created_by_name'],
        'createdByRole' => $r['created_by_role'],
        //this is when the latest payment was recorded.
        'paidAt' => iso($r['paid_at']),
        //this turns the 0 or 1 from the database into a real true or false.
        'cancelled' => (bool) $r['cancelled'],
        //this is a random code made when the order is created. It is for the future customer tracking page (tracking_base_url in config.php), and it is not guessable like the order number.
        'trackingToken' => $r['tracking_token'],
    ];
    //this adds when the order became ready, but only for queries that calculated it (the list).
    if (isset($r['ready_since'])) {
        $o['readySince'] = iso($r['ready_since']);
    }
    //this adds the status history only when it was asked for, so the list does not run an extra query per order.
    if ($history !== null) {
        $o['history'] = array_map(
            static fn(array $h) => ['status' => $h['status'], 'at' => iso($h['at']), 'by' => $h['by_name']],
            $history
        );
    }
    //this returns the finished order array.
    return $o;
}

//this loads one order of this shop. When $lock is true it adds FOR UPDATE, which locks the row until the transaction ends, so two people cannot change the same order at the same moment.
function order_row(int $id, string $shopId, bool $lock = false): array
{
    //this has both the id and the shop id, so an order of another shop is treated like a missing one.
    $r = row('SELECT * FROM orders WHERE id=? AND shop_id=?' . ($lock ? ' FOR UPDATE' : ''), [$id, $shopId]);
    //this answers 404 with a vague message, so nothing is revealed about orders of other shops.
    if (!$r) {
        throw new ApiError('This order is not available.', 404, 'not_found');
    }
    return $r;
}

//this loads the status history of an order (status, time, who), oldest first.
function order_history_rows(int $id): array
{
    return rows('SELECT status, at, by_name FROM order_history WHERE order_id=? ORDER BY id', [$id]);
}

//this builds the complete order for the reply: the order, the catalog names, and the history. Every action below returns this, so the screen always gets the fresh state.
function full_order(int $id, string $shopId): array
{
    $r = order_row($id, $shopId);
    return order_json($r, get_catalog($shopId), order_history_rows($id));
}

/* ----------------------------------------------------------------- lists */

/**
 * sql for orders that became ready at least n days ago. used for the list and the alert count.
 *
 * how it works: the inner query finds ready_since, which is the time of the latest "ready" row in order_history,
 * or the creation time when there is none. It keeps orders of one shop that are not cancelled and are still in status ready.
 * The outer query keeps the ones that have been ready for at least n whole days (TIMESTAMPDIFF).
 *
 * placeholders, in order: shop id, number of days.
 * the list and the count both use this same text, so the alert number can never disagree with the tab.
 * note: NOW() is the database server clock, so check that MySQL uses the same time zone as the shop if the alert looks wrong.
 */
function unclaimed_sql(): string
{
    //this returns the sql as text. The caller adds its own ORDER BY or wraps it in a COUNT.
    return "SELECT * FROM (
              SELECT o.*, COALESCE((SELECT h.at FROM order_history h WHERE h.order_id=o.id AND h.status='ready' ORDER BY h.id DESC LIMIT 1), o.created_at) AS ready_since
              FROM orders o WHERE o.shop_id=? AND o.cancelled=0 AND o.status='ready'
            ) x WHERE TIMESTAMPDIFF(DAY, x.ready_since, NOW()) >= ?";
}

//this is GET orders.list. It has three tabs: all, unpaid and unclaimed, chosen with ?tab=.
function api_orders_list(array $ctx): array
{
    //this is the shop of the signed-in account.
    $shopId = $ctx['shop']['id'];
    //this only accepts one of the three tab names and uses all when none is sent.
    $tab = in_enum($_GET, 'tab', ['all', 'unpaid', 'unclaimed'], 'all');
    //this reads from config.php how many days a ready order may wait before it counts as unclaimed.
    $days = (int) cfg('unclaimed_days', 3);
    //this loads the shop's catalog once for all the orders in the list.
    $cat = get_catalog($shopId);
    //this is the shared part of the query: orders of this shop that are not cancelled, with ready_since added as an extra column.
    $base = "SELECT o.*, COALESCE((SELECT h.at FROM order_history h WHERE h.order_id=o.id AND h.status='ready' ORDER BY h.id DESC LIMIT 1), o.created_at) AS ready_since
             FROM orders o WHERE o.shop_id=? AND o.cancelled=0";
    if ($tab === 'all') {
        //this is the all tab. Despite the name it only shows today's orders (created since midnight today), newest first. Older orders are found in the unpaid and unclaimed tabs or in a customer's history.
        $list = rows("$base AND o.created_at >= ? ORDER BY o.created_at DESC, o.id DESC", [$shopId, today_s() . ' 00:00:00']);
    } elseif ($tab === 'unpaid') {
        //this is the unpaid tab: every order with unpaid=1, from any day. The unpaid flag is kept up to date by create, update, pay and cancel.
        $list = rows("$base AND o.unpaid=1 ORDER BY o.created_at DESC, o.id DESC", [$shopId]);
    } else {
        //this is the unclaimed tab: ready orders that waited too long, the longest waiting first.
        $list = rows(unclaimed_sql() . ' ORDER BY x.ready_since ASC, x.id ASC', [$shopId, $days]);
    }
    //this counts the unclaimed orders on every call, so the alert badge is correct on every tab.
    $unclaimed = (int) val('SELECT COUNT(*) FROM (' . unclaimed_sql() . ') c', [$shopId, $days]);
    //this returns the orders of the tab, the number of unclaimed orders (for the alert badge on every tab) and the days setting that was used.
    return [
        'orders' => array_map(static fn(array $r) => order_json($r, $cat), $list),
        'unclaimedCount' => $unclaimed,
        'unclaimedDays' => $days,
    ];
}

//this is GET orders.get with ?id=. It returns one order with its history, for the order detail screen.
function api_orders_get(array $ctx): array
{
    //this reads the order id. It must be a whole number of at least 1.
    $id = in_int($_GET, 'id', 1, PHP_INT_MAX, null, 'Order');
    return ['order' => full_order($id, $ctx['shop']['id'])];
}

/* ----------------------------------------------------------- input rules */

/**
 * reads and checks the order form. prices are never taken from the browser; the server works out the total.
 * $cat is the shop's catalog. when an order is being edited, $old is its current row, so it can keep a
 * service or detergent that was deleted after the order was made.
 *
 * returns the cleaned values: name, phone, service (code), serviceName, detergent, fulfillment, address, scheduledAt, amountPaid.
 * any problem throws an ApiError with 422, so nothing is saved.
 */
function order_fields(array $in, array $cat, ?array $old = null): array
{
    //this reads the customer name. It is required and limited to 120 characters.
    $name = in_str($in, 'customerName', 120, true, 'Customer name');
    //this checks the phone as a Philippine mobile number and returns it in the standard format, or null when it does not look like one.
    $phone = ph_mobile(in_str($in, 'customerPhone', 40, true, 'Phone number'));
    //this refuses a bad number with an example of the right format.
    if ($phone === null) {
        throw new ApiError('Enter a mobile number like 0917-123-4567.', 422);
    }
    //this reads the service code (like wash or dry). The browser sends the code, never a price.
    $serviceCode = in_str($in, 'service', 40, true, 'Service');
    //this looks the service up in the shop's active list. An unknown or deleted code gives null.
    $service = find_service($cat, $serviceCode);
    //this is for edits. If the service was deleted since the order was made, but the order still uses it, the old service is kept so the order can still be edited.
    if (!$service && $old !== null && $old['service'] === $serviceCode) {
        $service = find_service($cat, $serviceCode, false);
    }
    //this refuses a service that is not valid.
    if (!$service) {
        throw new ApiError('Choose a valid service.', 422);
    }
    //this is the detergent rule: a service that does not use detergent (such as dry only) never has one, so it is forced to none.
    if (!(int) $service['uses_detergent']) {
        $detergent = 'none';
    } else {
        //this reads the detergent code. The ?: means an empty value becomes own, which is the customer bringing their own.
        $detergent = in_str($in, 'detergent', 40) ?: 'own';
        //this decides if the choice is allowed: own detergent, an active shop detergent, or (when editing) the same detergent the order already had, even if it was deleted later.
        $allowed = $detergent === 'own'
            || find_detergent($cat, $detergent) !== null
            || ($old !== null && $old['detergent'] === $detergent && ($detergent === 'none' || find_detergent($cat, $detergent, false) !== null));
        //this refuses an unknown detergent.
        if (!$allowed) {
            throw new ApiError('Choose a valid detergent.', 422);
        }
    }
    //this only accepts delivery or pickup.
    $fulfillment = in_enum($in, 'fulfillment', ['delivery', 'pickup']);
    //this makes the address required only for delivery, and empty for pickup.
    $address = $fulfillment === 'delivery' ? in_str($in, 'address', 255, true, 'Delivery address') : '';
    return [
        'name' => $name,
        'phone' => $phone,
        'service' => $serviceCode,
        'serviceName' => $service['name'],
        'detergent' => $detergent,
        'fulfillment' => $fulfillment,
        'address' => $address,
        //this turns the planned time from the browser into a database time. in_datetime() handles an empty value.
        'scheduledAt' => in_datetime($in['scheduledAt'] ?? null),
        //this is the money received now. It may be 0, up to MAX_MONEY.
        'amountPaid' => in_int($in, 'amountPaid', 0, MAX_MONEY, null, 'Amount paid'),
    ];
}

//this works out the price from the catalog. It returns the service part, the detergent part and the total.
function order_pricing(array $cat, string $service, string $detergent): array
{
    //this uses the current catalog price. The false argument lets deleted items be priced too, which matters when an old order is changed to keep its service.
    $serviceAmount = (int) (find_service($cat, $service, false)['price'] ?? 0);
    $detergentAmount = (int) (find_detergent($cat, $detergent, false)['price'] ?? 0); //this gives 0 for own detergent and for none, because they are not in the catalog, so they are free
    return ['service' => $serviceAmount, 'detergent' => $detergentAmount, 'total' => $serviceAmount + $detergentAmount];
}

//this gives the next visible order number of this shop (1001, 1002, ...). Every shop has its own counter.
//this must run inside a transaction. The FOR UPDATE lock makes two orders created at the same moment wait for each other, so they cannot get the same number.
function next_order_number(string $shopId): int
{
    //this makes sure the counter row exists (starting at 1000). IGNORE means nothing happens when it already exists.
    q('INSERT IGNORE INTO shop_counters (shop_id, orders) VALUES (?, 1000)', [$shopId]);
    //this reads and locks the counter, then adds one.
    $next = (int) val('SELECT orders FROM shop_counters WHERE shop_id=? FOR UPDATE', [$shopId]) + 1;
    //this saves the new counter value.
    q('UPDATE shop_counters SET orders=? WHERE shop_id=?', [$next, $shopId]);
    return $next;
}

/* --------------------------------------------------------------- actions */

//this is POST orders.create. It takes the order form, works out the price on the server, and saves the order, its first history row, the customer record and an audit entry, all together.
function api_orders_create(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    //this is who is creating the order (taken from the session).
    $user = $ctx['user'];
    $cat = get_catalog($shopId);
    //this reads and checks the form. Nothing is saved if anything is wrong.
    $f = order_fields(input(), $cat);
    //this works out the price on the server.
    $price = order_pricing($cat, $f['service'], $f['detergent']);
    //this is one time value used for the whole order, so the order, the history and the payment time all match.
    $now = now_s();
    //this is the customer key built from the phone, used to find or create the customer.
    $key = phone_key($f['phone']);

    //this runs the saves inside a transaction. If any step fails, none of them is kept.
    $id = tx(function () use ($ctx, $shopId, $user, $f, $price, $now, $key) {
        //this takes the next order number inside the same transaction.
        $number = next_order_number($shopId);
        //this inserts the order. The values in the list below follow the column order of the sql above.
        //this saves the status received, the creator's name and role, and paid_at only when something was paid now.
        //this saves service_amount and detergent_amount, so the order keeps the price it was made with.
        //this sets unpaid to 1 when the total is bigger than the money paid, and tracking_token to 20 random hex characters.
        q('INSERT INTO orders (shop_id, number, customer_name, customer_phone, customer_key, service, detergent, total, amount_paid,
                               fulfillment, address, scheduled_at, status, created_at, created_by_name, created_by_role, paid_at,
                               service_amount, detergent_amount, cancelled, unpaid, tracking_token)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)',
            [
                $shopId,
                $number,
                $f['name'],
                $f['phone'],
                $key,
                $f['service'],
                $f['detergent'],
                $price['total'],
                $f['amountPaid'],
                $f['fulfillment'],
                $f['address'],
                $f['scheduledAt'],
                'received',
                $now,
                $user['name'],
                $user['role'],
                $f['amountPaid'] > 0 ? $now : null,
                $price['service'],
                $price['detergent'],
                $price['total'] > $f['amountPaid'] ? 1 : 0,
                bin2hex(random_bytes(10))
            ]
        );
        //this gets the id of the order that was just inserted.
        $id = (int) db()->lastInsertId();
        //this writes the first row of the status history: received, now, by this person.
        q('INSERT INTO order_history (order_id, status, at, by_name) VALUES (?,?,?,?)', [$id, 'received', $now, $user['name']]);
        //this saves the customer in one statement. A new phone creates the customer. A known phone (ON DUPLICATE KEY) updates the name and phone, keeps the old address when the new one is empty, adds one to order_count, and sets last_order_at.
        q('INSERT INTO customers (shop_id, customer_key, name, phone, address, notes, order_count, last_order_at)
           VALUES (?,?,?,?,?,?,1,?)
           ON DUPLICATE KEY UPDATE name=VALUES(name), phone=VALUES(phone),
             address=IF(VALUES(address)<>\'\', VALUES(address), address),
             order_count=order_count+1, last_order_at=VALUES(last_order_at)',
            [$shopId, $key, $f['name'], $f['phone'], $f['address'], '', $now]
        );
        //this writes the audit entry with the order id and number, so the audit screen can point to the order.
        log_audit($ctx, 'Order created', "{$f['name']} · {$f['serviceName']} · ₱{$price['total']}", $id, $number);
        //this returns the order id out of the transaction, to the $id variable above.
        return $id;
    });
    //this reads the saved order back with its history and returns it.
    return ['order' => full_order($id, $shopId)];
}

//this is POST orders.update. It edits the details of an order. Status changes and payments have their own actions below.
function api_orders_update(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    $in = input();
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Order');
    $cat = get_catalog($shopId);

    //this runs the edit in a transaction with the order row locked, so two people cannot overwrite each other.
    tx(function () use ($ctx, $shopId, $id, $in, $cat) {
        //this loads and locks the current order. It is needed to compare the old values with the new ones.
        $old = order_row($id, $shopId, true);
        //this refuses to edit a cancelled order (409).
        if ((int) $old['cancelled'] === 1) {
            throw new ApiError('Cancelled orders cannot be edited.', 409, 'cancelled');
        }
        //this checks the form. $old lets it keep a service or detergent that was deleted after the order was made.
        $f = order_fields($in, $cat, $old);
        //this is the price rule on edit: the old price is kept unless the service or the detergent changed. Fixing a name or an address never re-prices an old order.
        if ($old['service'] === $f['service'] && $old['detergent'] === $f['detergent']) {
            $total = (int) $old['total'];
            $serviceAmount = $old['service_amount'];
            $detergentAmount = $old['detergent_amount'];
        } else {
            $price = order_pricing($cat, $f['service'], $f['detergent']);
            $total = $price['total'];
            $serviceAmount = $price['service'];
            $detergentAmount = $price['detergent'];
        }
        //this builds a list of what changed, using readable labels. array_filter keeps the entries that are true, and array_keys takes their labels.
        $changed = array_keys(array_filter([
            'name' => $old['customer_name'] !== $f['name'],
            'phone' => phone_key((string) $old['customer_phone']) !== phone_key($f['phone']),
            'service' => $old['service'] !== $f['service'],
            'detergent' => $old['detergent'] !== $f['detergent'],
            'total' => (int) $old['total'] !== $total,
            'amount paid' => (int) $old['amount_paid'] !== $f['amountPaid'],
            'delivery or pickup' => $old['fulfillment'] !== $f['fulfillment'],
            'address' => $old['address'] !== $f['address'],
            'schedule' => $old['scheduled_at'] !== $f['scheduledAt'],
        ]));
        //this does nothing when nothing changed, so there is no update and no audit entry.
        if (!$changed) {
            return;
        }
        //this moves paid_at to now only when the amount paid went up. Otherwise it keeps the old time.
        $paidAt = $f['amountPaid'] > (int) $old['amount_paid'] ? now_s() : $old['paid_at'];
        //this saves all the editable fields, and works out unpaid again from the new total and the amount paid.
        q('UPDATE orders SET customer_name=?, customer_phone=?, customer_key=?, service=?, detergent=?, service_amount=?, detergent_amount=?,
                             total=?, amount_paid=?, unpaid=?, fulfillment=?, address=?, scheduled_at=?, paid_at=? WHERE id=? AND shop_id=?',
            [
                $f['name'],
                $f['phone'],
                phone_key($f['phone']),
                $f['service'],
                $f['detergent'],
                $serviceAmount,
                $detergentAmount,
                $total,
                $f['amountPaid'],
                $total > $f['amountPaid'] ? 1 : 0,
                $f['fulfillment'],
                $f['address'],
                $f['scheduledAt'],
                $paidAt,
                $id,
                $shopId
            ]
        );
        //this writes what changed, for example "Changed name, address".
        log_audit($ctx, 'Order edited', 'Changed ' . implode(', ', $changed), $id, $old['number'] === null ? null : (int) $old['number']);
    });
    return ['order' => full_order($id, $shopId)];
}

//this is POST orders.status. It sets the status of an order.
//this does not force an order of steps. Any status from the STATUSES list can be set from any other status.
function api_orders_status(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    $in = input();
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Order');
    //this only accepts a status that exists in the STATUSES list.
    $status = in_enum($in, 'status', array_keys(STATUSES));
    //this runs in a transaction with the row locked.
    tx(function () use ($ctx, $shopId, $id, $status) {
        $o = order_row($id, $shopId, true);
        //this refuses to change a cancelled order (409).
        if ((int) $o['cancelled'] === 1) {
            throw new ApiError('This order was cancelled.', 409, 'cancelled');
        }
        //this does nothing when the order already has that status, so there is no duplicate history row.
        if ($o['status'] === $status) {
            return;
        }
        //this saves the new status.
        q('UPDATE orders SET status=? WHERE id=?', [$status, $id]);
        //this adds a history row with the time and the person. The unclaimed rule reads the latest ready row from here.
        q('INSERT INTO order_history (order_id, status, at, by_name) VALUES (?,?,?,?)', [$id, $status, now_s(), $ctx['user']['name']]);
        //this writes "Changed <old label> to <new label>" using the readable labels.
        log_audit($ctx, 'Status changed', 'Changed ' . STATUSES[$o['status']] . ' to ' . STATUSES[$status], $id, $o['number'] === null ? null : (int) $o['number']);
    });
    return ['order' => full_order($id, $shopId)];
}

//this is POST orders.pay. It records money received on an order. The amount is added to what was already paid.
function api_orders_pay(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    $in = input();
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Order');
    //this reads the amount received now (at least 1).
    $amount = in_int($in, 'amount', 1, MAX_MONEY, null, 'Amount received');
    //this runs in a transaction with the row locked, so two payments at once are both counted.
    tx(function () use ($ctx, $shopId, $id, $amount) {
        $o = order_row($id, $shopId, true);
        //this refuses a payment on a cancelled order (409).
        if ((int) $o['cancelled'] === 1) {
            throw new ApiError('This order was cancelled.', 409, 'cancelled');
        }
        //this is the new running total paid. Paying more than the total is allowed. The balance then shows 0.
        $paid = (int) $o['amount_paid'] + $amount;
        //this refuses a running total that would go over the money limit.
        if ($paid > MAX_MONEY) {
            throw new ApiError('That amount is too large.', 422);
        }
        $total = (int) $o['total'];
        //this saves the new total paid, the time, and the unpaid flag (1 while the total is bigger than the money paid).
        q('UPDATE orders SET amount_paid=?, paid_at=?, unpaid=? WHERE id=?', [$paid, now_s(), $total > $paid ? 1 : 0, $id]);
        //this writes the payment with the balance that is left.
        log_audit($ctx, 'Payment recorded', "Recorded ₱$amount payment · ₱" . max(0, $total - $paid) . ' balance', $id, $o['number'] === null ? null : (int) $o['number']);
    });
    return ['order' => full_order($id, $shopId)];
}

/**
 * cancelling removes the order from active lists but keeps its record.
 *
 * rules:
 *  - it is a soft cancel: cancelled=1, unpaid=0, and the time and the person are saved. Nothing is deleted.
 *  - cancelled orders are left out of the lists, the customer history and the reports, so money paid on them is not counted in the collected totals.
 *  - cancelling twice is harmless. The second call does nothing.
 */
function api_orders_cancel(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    $id = in_int(input(), 'id', 1, PHP_INT_MAX, null, 'Order');
    //this runs in a transaction with the row locked.
    tx(function () use ($ctx, $shopId, $id) {
        $o = order_row($id, $shopId, true);
        //this returns quietly when the order is already cancelled, so a double tap does nothing.
        if ((int) $o['cancelled'] === 1) {
            return;
        }
        //this marks the order cancelled and sets unpaid to 0, so it also leaves the unpaid tab. It saves when and by whom.
        q('UPDATE orders SET cancelled=1, unpaid=0, cancelled_at=?, cancelled_by=? WHERE id=?', [now_s(), $ctx['user']['name'], $id]);
        //this writes the audit entry with the customer name and the total.
        log_audit($ctx, 'Order cancelled', "{$o['customer_name']} · ₱{$o['total']}", $id, $o['number'] === null ? null : (int) $o['number']);
    });
    return ['order' => full_order($id, $shopId)];
}
?>