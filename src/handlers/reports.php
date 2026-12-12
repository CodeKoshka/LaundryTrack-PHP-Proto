<?php
declare(strict_types=1);

/**
 * handlers/reports.php: the numbers behind the reports screen, the csv export, and the printable page.
 *
 * who uses it:
 *  - reports.range  (api_reports_range) gives the numbers for the screen.
 *  - reports.export (api_reports_export) downloads a csv file.
 *  - report_print.php calls report_range() and report_data() directly, so the screen, the csv and the printout all use the same numbers.
 *  - all of it is owner only.
 *
 * rules:
 *  - a report covers at most 31 days, never the future, and never more than two years back.
 *  - money collected is counted on the day an order was created, using the amount paid on that order.
 *  - cancelled orders are never counted.
 *  - every query is limited to one shop id.
 */

/**
 * reads and checks the date range. reports cover up to 31 days at a time and never the future.
 *
 * input: the ?from=Y-m-d and ?to=Y-m-d parts of the address (both optional).
 * returns three values: [from, to, clamped].
 *  - to defaults to today, from defaults to 6 days before to (so the default is the last 7 days).
 *  - if from is after to, the two are swapped quietly.
 *  - a to date in the future, or a from date older than 731 days, is refused with 422.
 *  - a range longer than 31 days is shortened by moving the end date, and clamped is true so the screen can tell the person.
 */
function report_range(array $src): array
{
    //this reads the end date, using today when it is missing.
    $to = in_date($src, 'to', today_s());
    //this reads the start date, using 6 days before the end date when it is missing. Six days back plus the end day makes seven days.
    $from = in_date($src, 'from', add_days($to, -6));
    //this swaps the dates when they were typed the wrong way round. Y-m-d text sorts like real dates, so a plain > works.
    if ($from > $to) {
        [$from, $to] = [$to, $from];
    }
    //this refuses the future and anything older than two years (731 days).
    if ($to > today_s() || $from < add_days(today_s(), -731)) {
        throw new ApiError('Choose dates up to today, within the last two years.', 422);
    }
    //this flag becomes true only when the range had to be shortened below.
    $clamped = false;
    //this is the 31 day limit. From the first day, 30 more days is the 31st day. A longer range is cut at that day.
    if ($to > add_days($from, 30)) {
        $to = add_days($from, 30);
        $clamped = true;
    }
    //this returns three values. Callers that only need the dates can unpack the first two and ignore the third, like report_print.php does.
    return [$from, $to, $clamped];
}

/**
 * collected money is counted on the day the order was created (the amount paid on it),
 * the same way as the flutter reports.
 *
 * what this means: a payment recorded days later (orders.pay) is still counted on the order's creation day,
 * because the total comes from the running amount_paid on the order row, not from a list of payments.
 *
 * returns one array with:
 *  - days, collected, expenses: three lists of the same length. Index 0 is the first day in all three, and so on.
 *    Days with no data are still in the list with 0.
 *  - totalCollected, totalExpenses, net (collected minus expenses).
 *  - customers: how many different customers ordered, and expenseCount: how many expense entries.
 *  - orders: every order in the range, newest first.
 */
function report_data(string $shopId, string $from, string $to): array
{
    //this is the start of the range (midnight of the first day).
    $start = "$from 00:00:00";
    //this is the end of the range: midnight after the last day, and it is not included in the queries below.
    $end = add_days($to, 1) . ' 00:00:00';

    //this builds the list of every date from the first day to the last day, so days with no orders or expenses still show up as zero.
    $days = [];
    //this steps one day at a time. Comparing Y-m-d text with <= works because that format sorts like dates.
    for ($d = $from; $d <= $to; $d = add_days($d, 1)) {
        $days[] = $d;
    }
    //this will map a date to the money collected on that date.
    $collectedBy = [];
    //this sums amount_paid per day for this shop. cancelled=0 leaves out cancelled orders. DATE_FORMAT cuts the time away so GROUP BY works per day.
    foreach (rows("SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS d, SUM(amount_paid) AS s FROM orders
                   WHERE shop_id=? AND cancelled=0 AND created_at>=? AND created_at<? GROUP BY d", [$shopId, $start, $end]) as $r) {
        $collectedBy[$r['d']] = (int) $r['s'];
    }
    //this will map a date to the expenses of that date.
    $expensesBy = [];
    //this sums the expense amounts per day, with the same day logic.
    foreach (rows("SELECT DATE_FORMAT(expense_date, '%Y-%m-%d') AS d, SUM(amount) AS s FROM expenses
                   WHERE shop_id=? AND expense_date>=? AND expense_date<? GROUP BY d", [$shopId, $start, $end]) as $r) {
        $expensesBy[$r['d']] = (int) $r['s'];
    }
    //this lines the money up with the days list. A day that has no sum gets 0 through the ?? fallback. Index i here matches index i in $days.
    $collected = array_map(static fn(string $d) => $collectedBy[$d] ?? 0, $days);
    //this does the same for expenses, so both lists can be read with the same index (report_print.php draws its bars this way).
    $expenses = array_map(static fn(string $d) => $expensesBy[$d] ?? 0, $days);

    //this loads the orders of the range (not cancelled, newest first) with only the columns the report needs. It has no limit, and api_reports_range() trims it for the screen.
    $orders = rows('SELECT id, number, customer_name, created_at, amount_paid FROM orders
                    WHERE shop_id=? AND cancelled=0 AND created_at>=? AND created_at<? ORDER BY created_at DESC, id DESC', [$shopId, $start, $end]);
    //this counts different customers (by customer_key), so one person with three orders counts once.
    $customers = (int) val('SELECT COUNT(DISTINCT customer_key) FROM orders WHERE shop_id=? AND cancelled=0 AND created_at>=? AND created_at<?', [$shopId, $start, $end]);
    //this counts the expense entries in the range.
    $expenseCount = (int) val('SELECT COUNT(*) FROM expenses WHERE shop_id=? AND expense_date>=? AND expense_date<?', [$shopId, $start, $end]);

    //this adds the daily values. The report totals are always the sum of what is drawn in the chart, so they cannot disagree.
    $totalCollected = array_sum($collected);
    $totalExpenses = array_sum($expenses);
    //this returns everything in one array that the screen, the csv and the printout all read.
    return [
        'from' => $from,
        'to' => $to,
        'days' => $days,
        'collected' => $collected,
        'expenses' => $expenses,
        'totalCollected' => $totalCollected,
        'totalExpenses' => $totalExpenses,
        'net' => $totalCollected - $totalExpenses,
        'customers' => $customers,
        'expenseCount' => $expenseCount,
        //this converts the order rows. date is the first 10 characters of created_at (the Y-m-d part), which is what the csv and the printout show.
        'orders' => array_map(static fn(array $o) => [
            'id' => (int) $o['id'],
            'number' => $o['number'] === null ? null : (int) $o['number'],
            'customerName' => $o['customer_name'],
            'createdAt' => iso($o['created_at']),
            'date' => substr($o['created_at'], 0, 10),
            'amountPaid' => (int) $o['amount_paid'],
        ], $orders),
    ];
}

//this is GET reports.range. It gives the numbers for the screen.
function api_reports_range(array $ctx): array
{
    //this reads and checks the date range, and keeps the clamped flag so the screen can say the range was shortened to 31 days.
    [$from, $to, $clamped] = report_range($_GET);
    //this loads all the numbers for this shop and range. The shop id comes from the session.
    $d = report_data($ctx['shop']['id'], $from, $to);
    //this saves the full count first, so the screen can say how many orders there are even though it only receives the first 100.
    $d['orderCount'] = count($d['orders']);
    $d['orders'] = array_slice($d['orders'], 0, 100); //this keeps the screen reply small: only the latest 100 orders are sent, and the csv export has all of them
    //this tells the screen if the end date was moved back to keep the range inside 31 days.
    $d['clamped'] = $clamped;
    //ako na bahala sa php pa ayos nung js part
    //this means the js reads the same keys as report_data() plus orderCount and clamped.
    return $d;
}

/* ---------------------------------------------------------------- csv */

/**
 * quotes a cell. text that a spreadsheet could run as a formula gets a leading apostrophe.
 *
 * why: Excel and similar programs run a cell as a formula when it starts with = + - @ (or a tab or return).
 * A customer name typed as =HYPERLINK(...) could then do harm when the owner opens the file. This is called csv injection.
 * Real numbers like -5 are left alone, because they are harmless and should stay numbers.
 *
 * quoting rule: a cell that contains a quote, a comma, or a line break is wrapped in double quotes, and inner quotes are doubled.
 */
function csv_cell(string|int $v): string
{
    //this accepts a string or an int and works with text from here on.
    $s = (string) $v;
    //this checks if the first character is one of the formula starters, and is not a plain number.
    if ($s !== '' && strpbrk($s[0], "=+-@\t\r") !== false && !is_numeric($s)) {
        //this adds the apostrophe, which tells the spreadsheet to treat the cell as plain text.
        $s = "'" . $s;
    }
    //this wraps the cell in quotes only when needed, doubling any quote inside it (the csv rule).
    return preg_match('/[",\r\n]/', $s) ? '"' . str_replace('"', '""', $s) . '"' : $s;
}

//this builds the whole csv file as one text. It has a summary part (one row per day, totals) and, if $withOrders is true, an order list.
function report_csv(array $d, string $shopName, bool $withOrders): string
{
    //this collects the file line by line. The title goes through csv_cell() because a shop name could start with a formula character.
    $lines = [
        csv_cell("$shopName report"),
        "Range,{$d['from']} to {$d['to']}",
        '',
        'Date,Collected,Expenses,Net',
    ];
    //this adds one row per day: date, collected, expenses and net. The values are numbers from the database, so they need no quoting.
    foreach ($d['days'] as $i => $day) {
        $lines[] = "$day,{$d['collected'][$i]},{$d['expenses'][$i]}," . ($d['collected'][$i] - $d['expenses'][$i]);
    }
    //this adds the totals row and then the number of different customers.
    $lines[] = "Total,{$d['totalCollected']},{$d['totalExpenses']},{$d['net']}";
    $lines[] = "Unique customers,{$d['customers']}";
    //this adds the optional order list. It is left out when the address has orders=0.
    if ($withOrders) {
        $lines[] = '';
        $lines[] = 'Order,Customer,Date,Paid';
        //this adds one row per order. The order number shows as #1001, or New when the order has no number yet. Names go through csv_cell().
        foreach ($d['orders'] as $o) {
            $lines[] = implode(',', [csv_cell($o['number'] === null ? 'New' : '#' . $o['number']), csv_cell($o['customerName']), $o['date'], $o['amountPaid']]);
        }
    }
    return "\xEF\xBB\xBF" . implode("\r\n", $lines) . "\r\n"; //this starts the file with a utf-8 byte order mark (bom), so Excel reads the peso sign and names with accents correctly
}

//this is GET reports.export. The return type "never" means it always ends the script itself (with exit) and never returns to api.php.
//this means api.php's json_out() is not used here, and the reply is a csv download instead of json.
function api_reports_export(array $ctx): never
{
    //this uses the same range rules as the screen. The third value (clamped) is not kept here, so a range over 31 days is shortened without a notice in the file.
    [$from, $to] = report_range($_GET);
    //this loads the same numbers as the screen.
    $d = report_data($ctx['shop']['id'], $from, $to);
    //this builds the file text. The orders part is on by default, and ?orders=0 turns it off.
    $csv = report_csv($d, $ctx['shop']['name'], ($_GET['orders'] ?? '1') !== '0');
    //this makes the file name stamp from the end date, for example 20261212.
    $stamp = str_replace('-', '', $to);
    //this replaces the json content type that api.php sent at the top, and tells the browser this is csv in utf-8.
    header('Content-Type: text/csv; charset=utf-8');
    //this makes the browser download the reply as a file named report-<date>.csv instead of showing it.
    header("Content-Disposition: attachment; filename=\"report-$stamp.csv\"");
    //this prints the file text as the reply body.
    echo $csv;
    //this ends the script here, so nothing else (like a json reply) is added after the file.
    exit;
}
?>