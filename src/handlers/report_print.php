<?php
declare(strict_types=1);

//this turns on strict typing for this file only, so a wrong type passed to a function throws an error instead of being silently converted.

//this loads the shared setup code (config, database, helpers like e()) and the session code.
require __DIR__ . '/src/bootstrap.php';
require __DIR__ . '/src/auth.php';
//this loads the reports handler because it holds report_range() and report_data(). The reports api (reports.range and reports.export) uses the same two functions, so the printout, the screen and the csv all show the same numbers.
require __DIR__ . '/src/handlers/reports.php';

//this sends the standard headers for html pages. It has to run before any html is printed.
send_page_headers();

//this block checks who is asking and builds the report data. Any failure ends the script with a plain message, so the html below only runs with good data.
try {
    //this asks who is signed in. It returns the context (account and shop) or an empty value when nobody is.
    $ctx = session_ctx();
    //this sends signed-out visitors to the login page, the same rule as app.php.
    if (!$ctx) {
        header('Location: login.php');
        exit;
    }
    //this is the permission rule: only the shop owner may print reports. Staff get a 403 (forbidden).
    //this also refuses a blocked account, because account_block() gives back a reason when the account is not allowed to work, and null when it is fine.
    if (account_block($ctx) !== null || $ctx['user']['role'] !== 'owner') {
        http_response_code(403);
        echo 'Only the shop owner can print reports.';
        exit;
    }
    //this reads the date range from the address (from and to). report_range() really returns three values: from, to and a clamped flag. It swaps the dates when they are the wrong way round, refuses the future or anything older than two years (ApiError 422), and cuts a range longer than 31 days.
    //this keeps only the first two values, so a range over 31 days is shortened on the printout without a notice, unlike the screen, which gets the clamped flag.
    [$from, $to] = report_range($_GET);
    //this loads all the numbers for the range. It is given the shop id from the session, never from the address, so one shop can never print another shop's report.
    $d = report_data($ctx['shop']['id'], $from, $to);
} catch (ApiError $ex) {
    //this handles the errors thrown on purpose (like a bad date range). The status code and message come from the error itself, escaped before printing.
    http_response_code($ex->status);
    echo e($ex->getMessage());
    exit;
} catch (Throwable $ex) {
    //this handles anything unexpected. The full error goes to the php error log, and the person only sees a short hint, since the usual cause is MySQL being off.
    error_log('LaundryTrack report print: ' . $ex);
    http_response_code(500);
    echo 'The report could not be built. Check that MySQL is running.';
    exit;
}

//this decides if the orders table is printed. It is on by default, and adding ?orders=0 to the address turns it off for a one page summary.
$withOrders = ($_GET['orders'] ?? '1') !== '0';
//this keeps the shop name from the session, used in the page title and the heading.
$shopName = $ctx['shop']['name'];
//this formats whole pesos. It puts a minus first for negatives, then the peso sign, then the number with thousands commas, so -1500 becomes -₱1,500.
//this takes an int on purpose, money is stored as whole pesos here and there are no centavos.
$money = static fn(int $v): string => ($v < 0 ? '-' : '') . '₱' . number_format(abs($v));
//this turns a Y-m-d date into a readable one like 5 Dec 2026.
$fmt = static fn(string $ymd): string => (new DateTime($ymd))->format('j M Y');
//this makes two date objects so the code below can compare the start and end of the range.
$a = new DateTime($from);
$b = new DateTime($to);
//this builds the range text under the title, and it gets shorter when it can.
//this is one day: show the single date only.
if ($from === $to) {
    $rangeLabel = $fmt($from);
//this is the same month and year: show the first day number, then the full end date, like 5 - 12 Dec 2026.
} elseif ($a->format('Y-m') === $b->format('Y-m')) {
    $rangeLabel = $a->format('j') . ' - ' . $fmt($to);
//this is a range across months or years: show both full dates.
} else {
    $rangeLabel = $fmt($from) . ' - ' . $fmt($to);
}

//this is the original note, fixed: it builds a bar chart drawn as plain svg so it prints sharply.
//this works because svg is vector, so it stays crisp on paper and in a saved pdf, which a picture or a canvas chart would not.
//this finds the tallest value across both series. Every bar height is a share of it. The 1 inside max() stops a divide by zero when a period has no money at all.
$max = max(1, ...$d['collected'], ...$d['expenses']);
//this counts how many days are in the chart.
$n = count($d['days']);
//this is the chart width in svg units. The svg scales to the page width later, so this is a drawing size and not pixels.
$W = 700;
//this is the height of the bar area. The day numbers are drawn under it.
$H = 150;
//this is the width given to one day. max(1, $n) protects against dividing by zero.
$slot = $W / max(1, $n);
//this is the width of one bar: a bit under half a slot, but never wider than 14 so a short range does not give fat bars.
$bw = min(14, $slot / 2.6);
//this collects the svg shapes as text. It is printed unescaped below, which is safe because it is built only from numbers and fixed text, never from user input.
$bars = '';
//this draws one pair of bars for each day, the money collected and the expenses.
foreach ($d['days'] as $i => $day) {
    //this is the middle of this day's slot, the point both bars are placed around.
    $cx = $slot * $i + $slot / 2;
    //this turns the day's collected amount into a bar height. The same for expenses on the next line.
    $hc = $H * $d['collected'][$i] / $max;
    $he = $H * $d['expenses'][$i] / $max;
    //this draws the teal collected bar on the left of the middle. y is H minus the height, because svg counts y downward and the bars must grow up from the baseline.
    $bars .= sprintf('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="#0E7C86"/>', $cx - $bw - 1, $H - $hc, $bw, $hc);
    //this draws the grey expenses bar on the right of the middle, with a 1 unit gap between the pair.
    $bars .= sprintf('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="#8A99A6"/>', $cx + 1, $H - $he, $bw, $he);
    //this writes the day number under the pair. Up to 16 days every day is labeled, and after that only every second day, so the numbers do not crowd.
    //this takes characters 8 and 9 of the Y-m-d text, the day part, and casts it to int so 05 becomes 5.
    if ($n <= 16 || $i % 2 === 0) {
        $bars .= sprintf('<text x="%.1f" y="%d" font-size="10" text-anchor="middle" fill="#5B6B78">%d</text>', $cx, $H + 14, (int) substr($day, 8, 2));
    }
}
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <!--this title also becomes the default file name when the person saves the page as a pdf, so it carries the shop name and the dates.-->
    <title><?= e($shopName) ?> report <?= e($from) ?> to <?= e($to) ?></title>
    <!--this is a separate stylesheet made for printing, not the app one.-->
    <link rel="stylesheet" href="assets/css/print.css">
</head>

<body>
    <!--this top bar is the screen only helper. The no-print class hides it on paper, so the button never shows up in the printout.-->
    <!--this button has the id printBtn. print.js most likely opens the print dialog when it is clicked.-->
    <div class="bar no-print"><span>Use <strong>Print</strong>, then choose "Save as PDF" as the printer to keep a
            copy.</span><button id="printBtn" type="button">Print or save as PDF</button></div>
    <main class="sheet">
        <!--this is the report heading. Everything printed from the database goes through e(), so a shop name with symbols cannot break the page.-->
        <h1><?= e($shopName) ?> report</h1>
        <p class="muted"><?= e($rangeLabel) ?> - Philippine time (PHT)</p>

        <!--this row shows the four headline numbers. Customers is a plain count, the other three are pesos through $money. Net is collected minus expenses.-->
        <div class="stats">
            <div><span>Customers</span><strong><?= (int) $d['customers'] ?></strong></div>
            <div><span>Collected</span><strong><?= e($money($d['totalCollected'])) ?></strong></div>
            <div><span>Expenses</span><strong><?= e($money($d['totalExpenses'])) ?></strong></div>
            <div><span>Net</span><strong><?= e($money($d['net'])) ?></strong></div>
        </div>

        <h2>Daily collected and expenses</h2>
        <!--this is the legend in words, so the chart still reads on a black and white printer. It also tells the value of the tallest bar.-->
        <p class="muted small">Teal: collected. Grey: expenses. Tallest bar = <?= e($money($max)) ?>.</p>
        <!--this svg uses a viewBox, so it scales to the full width. The extra 20 units under the bars leave room for the day numbers.-->
        <svg viewBox="0 0 <?= $W ?> <?= $H + 20 ?>" width="100%" role="img" aria-label="Daily collected and expenses">
            <!--this prints the baseline first, then the bars built in the loop above.-->
            <line x1="0" y1="<?= $H ?>" x2="<?= $W ?>" y2="<?= $H ?>" stroke="#C9D3DA" /><?= $bars ?>
        </svg>

        <!--this orders section is optional. It is skipped completely when the address has orders=0.-->
        <?php if ($withOrders): ?>
            <h2>Orders</h2>
            <!--this shows a short message when the range has no orders, and the table when it has.-->
            <?php if (!$d['orders']): ?>
                <p class="muted">No orders in this period.</p><?php else: ?>
                <table>
                    <thead>
                        <tr>
                            <th>Order</th>
                            <th>Customer</th>
                            <th>Date</th>
                            <th class="r">Paid</th>
                        </tr>
                    </thead>
                    <tbody>
                        <!--this prints one row per order. The "r" class lines the money column up to the right.-->
                        <?php foreach ($d['orders'] as $o): ?>
                            <tr>
                                <!--this shows an order with no number yet as New, otherwise it shows the number with a # in front.-->
                                <td><?= $o['number'] === null ? 'New' : '#' . (int) $o['number'] ?></td>
                                <td><?= e($o['customerName']) ?></td>
                                <td><?= e($fmt($o['date'])) ?></td>
                                <td class="r"><?= e($money($o['amountPaid'])) ?></td>
                            </tr>
                        <?php endforeach; ?>
                    </tbody>
                </table>
            <!--this single line closes two ifs at once: the "has orders" check and the "with orders" check above.-->
            <?php endif; endif; ?>
        <!--this footer stamps when the page was printed, using the timezone from config.php, so it reads in Philippine time.-->
        <p class="muted small foot">Printed <?= e(date('j M Y, g:i A')) ?> PHT</p>
    </main>
    <!--ako na bahala sa php pa ayos nung js part-->
    <!--this loads print.js as a normal script, not a module. It is a tiny file that wires up the print button.-->
    <script src="assets/js/print.js"></script>
</body>

</html>
