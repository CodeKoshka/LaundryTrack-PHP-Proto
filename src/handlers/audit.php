<?php
declare(strict_types=1);

/**
 * handlers/audit.php: the audit log screen (route audit.day in api.php).
 *
 * what this file does:
 *  - reads the audit_log table for one day and sends it back as json, newest entry first.
 *  - it only reads. Rows are added by log_audit() in the other handlers whenever something important happens
 *    (an order is created, an expense is deleted, staff is added, and so on).
 *
 * rules:
 *  - owner only. The route table in api.php blocks staff accounts before this function is called.
 *  - always limited to the signed-in account's own shop. The shop id comes from the session, never from the request.
 *  - one calendar day per call, and at most 1000 entries for that day.
 */


//this is the handler for api.php?a=audit.day. The optional address part ?date=YYYY-MM-DD picks the day, and today is used when it is missing.
//this receives $ctx, the signed-in account (user and shop). The route is owner only, so only owners ever reach this code.
function api_audit_day(array $ctx): array
{
    //this reads and checks the date. in_date() makes sure it is a real Y-m-d date and falls back to today (in the shop's time zone) when it is missing.
    $date = in_date($_GET, 'date', today_s());
    //this loads the log entries of that day. rows() runs the query and gives back every matching row as an array.
    //this only reads one shop (shop_id=?), so one shop can never see another shop's trail.
    //this uses a half open range: from midnight of the chosen day (included) up to midnight of the next day (not included). An entry made at exactly 00:00:00 lands on one day only.
    //this sorts newest first, and uses id as the tie breaker so entries made in the same second keep a steady order.
    //this has LIMIT 1000 so a very busy day cannot send a huge reply.
    $list = rows(
        'SELECT * FROM audit_log WHERE shop_id=? AND at >= ? AND at < ? ORDER BY at DESC, id DESC LIMIT 1000',
        //this passes the values for the ? placeholders in the same order: the shop id from the session, the start of the day, and the start of the next day (add_days gives the next date).
        //this is why the values are bound as parameters and never pasted into the sql text, which keeps it safe from sql injection.
        [$ctx['shop']['id'], "$date 00:00:00", add_days($date, 1) . ' 00:00:00']
    );
    //this builds the reply as {"entries": [...]}. Every database row is converted to the camelCase shape the javascript expects.
    //ako na bahala sa php pa ayos nung js part
    //this means the js must read these exact key names (byName, byRole, orderId, orderNumber), so keep them if you touch this.
    return [
        //this maps over every row with a small static arrow function. static means it cannot touch $this, so it stays self contained.
        'entries' => array_map(static fn(array $e) => [
            //this casts ids to int because the database driver hands back every column as a string.
            'id' => (int) $e['id'],
            //this turns the database time into an iso 8601 text that the browser can parse and show in the local format.
            'at' => iso($e['at']),
            //this is who did it. It is plain text stored in the row when the action happened, so old entries keep the name used back then.
            //this also shows "Control panel" with the role "system" for actions made from the temporary control panel on the sign-in page.
            'byName' => $e['by_name'],
            'byRole' => $e['by_role'],
            'action' => $e['action'],
            //this is the free text line written by log_audit(), for example the changed fields or a peso amount.
            //this is sent as is, so the interface has to escape it when it shows it.
            'details' => $e['details'],
            //this keeps null for entries that are not about an order (expenses, staff, prices). Order entries carry the order id and the visible order number so the screen can point to the order.
            'orderId' => $e['order_id'] === null ? null : (int) $e['order_id'],
            'orderNumber' => $e['order_number'] === null ? null : (int) $e['order_number'],
        ], $list)
    ];
}
?>