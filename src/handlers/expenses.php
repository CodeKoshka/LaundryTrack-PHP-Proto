<?php
declare(strict_types=1);

/**
 * handlers/expenses.php: the shop's expenses (money going out).
 *
 * routes handled here, all owner only because it is shop money:
 *  - expenses.day      GET   the expenses of one day
 *  - expenses.add      POST
 *  - expenses.update   POST
 *  - expenses.delete   POST  a real delete. It sends the removed expense back so the app can offer undo.
 *  - expenses.restore  POST  the undo, puts a deleted expense back with its old id and time
 *
 * rules:
 *  - the category must be one of the keys of EXPENSE_CATEGORIES (defined in the src folder).
 *  - amounts are whole pesos, from 1 up to MAX_MONEY (10,000,000, defined in orders.php).
 *  - a date can be today or earlier, up to two years back.
 *  - every query is limited to the signed-in account's shop, taken from the session.
 *  - every change is written to the audit log with log_audit().
 */

//this converts one expenses row into the shape the app uses.
function expense_json(array $e): array
{
    //ako na bahala sa php pa ayos nung js part
    //this means the js reads these exact keys (id, category, categoryLabel, note, amount, date, createdBy).
    return [
        'id' => (int) $e['id'],
        'category' => $e['category'],
        //this is the readable name of the category. If a category is not in the list anymore, its raw code is shown instead of failing.
        'categoryLabel' => EXPENSE_CATEGORIES[$e['category']] ?? $e['category'],
        'note' => $e['note'],
        //this is the amount in whole pesos, cast to int.
        'amount' => (int) $e['amount'],
        //this is the date and time of the expense as iso text. The undo (expenses.restore) sends this same value back, so the time survives a delete and restore.
        'date' => iso($e['expense_date']),
        //this is the name of the person who saved it, stored as text.
        'createdBy' => $e['created_by'],
    ];
}

//this loads one expense by id, but only if it belongs to this shop. It is used before editing, and after saving to return the fresh row.
function expense_row(int $id, string $shopId): array
{
    //this has both id and shop_id in the where part, so an id from another shop looks exactly like an id that does not exist.
    $e = row('SELECT * FROM expenses WHERE id=? AND shop_id=?', [$id, $shopId]);
    //this answers 404 when there is no such expense in this shop.
    if (!$e) {
        throw new ApiError('That expense was not found.', 404, 'not_found');
    }
    return $e;
}

/**
 * expenses can be recorded for today or earlier, up to two years back.
 *
 * rule: the date comes in as Y-m-d text and is compared as text, which works because that format sorts the same way as real dates.
 * 731 days is two years including a leap day.
 */
function expense_date(array $in): string
{
    //this reads the date. It is required here, because there is no default after the second value is left out.
    $date = in_date($in, 'date');
    //this refuses a date in the future, or older than 731 days, with a 422.
    if ($date > today_s() || $date < add_days(today_s(), -731)) {
        throw new ApiError('Choose today or an earlier date within the last two years.', 422);
    }
    return $date;
}

/**
 * today keeps the current time of day; other days are recorded at noon. an unchanged day keeps its original time.
 *
 * why: the screen only picks a day, not a time. Noon is a safe middle value, so the expense stays on the chosen day
 * even if a time zone shifts it a few hours. An edit that keeps the same day keeps the exact old time.
 */
function expense_when(string $ymd, ?string $oldWhen = null): string
{
    //this is the edit case. If the day did not change (the first 10 characters, the Y-m-d part, are equal), the old time is kept.
    if ($oldWhen !== null && substr($oldWhen, 0, 10) === $ymd) {
        return $oldWhen;
    }
    //this gives today's expenses the real current time, and gives any other day 12:00:00.
    return $ymd === today_s() ? now_s() : "$ymd 12:00:00";
}

//this reads and checks the expense form. It is shared by add and update, so both have the same rules.
function expense_fields(array $in): array
{
    return [
        //this only accepts a category that is in the list. Anything else is a 422.
        'category' => in_enum($in, 'category', array_keys(EXPENSE_CATEGORIES)),
        //this reads the amount: a whole number from 1 up to MAX_MONEY. The last value is the field name for the error message.
        'amount' => in_int($in, 'amount', 1, MAX_MONEY, null, 'Amount'),
        //this reads the optional description (200 characters max). The false means it is not required.
        'note' => in_str($in, 'note', 200, false, 'Description'),
        //this runs the date rule above.
        'date' => expense_date($in),
    ];
}

//this builds the line shown in the audit log, like "Supplies · note · ₱250". The note part is left out when the note is empty.
function expense_audit_text(array $f): string
{
    return EXPENSE_CATEGORIES[$f['category']] . ($f['note'] === '' ? '' : " · {$f['note']}") . " · ₱{$f['amount']}";
}

//this is GET expenses.day. It sends the expenses of one day for the expenses screen.
function api_expenses_day(array $ctx): array
{
    //this reads ?date=Y-m-d and uses today when it is missing.
    $date = in_date($_GET, 'date', today_s());
    //this loads the day's expenses, newest first. The range goes from midnight to the next midnight (the end is not included), and it has no row limit.
    $list = rows(
        'SELECT * FROM expenses WHERE shop_id=? AND expense_date >= ? AND expense_date < ? ORDER BY expense_date DESC, id DESC',
        [$ctx['shop']['id'], "$date 00:00:00", add_days($date, 1) . ' 00:00:00']
    );
    //this returns the list in the app's shape.
    return ['expenses' => array_map('expense_json', $list)];
}

//this is POST expenses.add. It saves a new expense.
function api_expenses_add(array $ctx): array
{
    //this reads and checks the whole form in one go. If anything is wrong, an ApiError stops here and nothing is saved.
    $f = expense_fields(input());
    //this works out the saved time: the real time for today, noon for other days.
    $when = expense_when($f['date']);
    //this saves the expense with the shop id from the session, and the name of the signed-in person as created_by.
    q(
        'INSERT INTO expenses (shop_id, category, note, amount, expense_date, created_by) VALUES (?,?,?,?,?,?)',
        [$ctx['shop']['id'], $f['category'], $f['note'], $f['amount'], $when, $ctx['user']['name']]
    );
    //this gets the id the database just gave to the new row.
    $id = (int) db()->lastInsertId();
    //this writes the audit entry.
    log_audit($ctx, 'Expense added', expense_audit_text($f));
    //this reads the row back from the database and returns it, so the app gets exactly what is stored.
    return ['expense' => expense_json(expense_row($id, $ctx['shop']['id']))];
}

//this is POST expenses.update. It changes an existing expense.
function api_expenses_update(array $ctx): array
{
    //this reads the request body (the decoded json).
    $in = input();
    //this is the shop of the signed-in account, used in every query below.
    $shopId = $ctx['shop']['id'];
    //this reads the expense id. It must be a whole number of at least 1.
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Expense');
    //this loads the current row first. It gives a 404 when it is not found, and keeps the old time and amount for later.
    $old = expense_row($id, $shopId);
    //this checks the new values with the same rules as add.
    $f = expense_fields($in);
    //this updates the row. The where part has both id and shop_id, so only this shop's row can change.
    q(
        'UPDATE expenses SET category=?, note=?, amount=?, expense_date=? WHERE id=? AND shop_id=?',
        [$f['category'], $f['note'], $f['amount'], expense_when($f['date'], $old['expense_date']), $id, $shopId]
    );
    //this writes the audit line as "Category · old amount to new amount". Note that it always shows both amounts, even when only the category or note changed.
    log_audit($ctx, 'Expense edited', EXPENSE_CATEGORIES[$f['category']] . " · ₱{$old['amount']} to ₱{$f['amount']}");
    //this returns the saved row.
    return ['expense' => expense_json(expense_row($id, $shopId))];
}

/**
 * returns the removed expense so the app can offer undo.
 *
 * this is a real delete (the row is gone from the table). The app keeps the returned expense in memory
 * and, if the person taps undo, sends it back to expenses.restore.
 */
function api_expenses_delete(array $ctx): array
{
    $shopId = $ctx['shop']['id'];
    //this reads the expense id from the request.
    $id = in_int(input(), 'id', 1, PHP_INT_MAX, null, 'Expense');
    //this loads the row first, so the audit text and the returned copy are complete, and so a missing expense gives a 404.
    $e = expense_row($id, $shopId);
    //this deletes the row, only if it belongs to this shop.
    q('DELETE FROM expenses WHERE id=? AND shop_id=?', [$id, $shopId]);
    //this keeps a trace of what was deleted, because the row itself is gone.
    log_audit($ctx, 'Expense deleted', EXPENSE_CATEGORIES[$e['category']] . " · ₱{$e['amount']}");
    //this returns the deleted expense so the app can offer undo.
    return ['expense' => expense_json($e)];
}

/**
 * undo for a delete: puts the expense back with its original id and time.
 *
 * rules:
 *  - the app sends back the values it got from expenses.delete (id, category, amount, note, date).
 *  - category, amount and note are checked again with the usual rules. The date is read with in_iso(), which turns the iso text back into a database time.
 *  - if a row with that id exists, the restore is refused with 409.
 *  - created_by is set to the person who restores it, not the original author.
 */
function api_expenses_restore(array $ctx): array
{
    //this reads the request body (the decoded json).
    $in = input();
    $shopId = $ctx['shop']['id'];
    //this reads the old id, because the undo reinserts the row with the same id.
    $id = in_int($in, 'id', 1, PHP_INT_MAX, null, 'Expense');
    //this checks the category again. The browser data is never trusted just because it came from this server earlier.
    $category = in_enum($in, 'category', array_keys(EXPENSE_CATEGORIES));
    //this checks the amount again (1 up to MAX_MONEY).
    $amount = in_int($in, 'amount', 1, MAX_MONEY, null, 'Amount');
    //this reads the note (200 characters max, optional).
    $note = in_str($in, 'note', 200);
    //this turns the iso time (the date value from expenses.delete) back into a database time. The two year date rule is not run again here.
    $when = in_iso($in['date'] ?? null);
    //this checks the id is free. It does not filter by shop, because an id is unique in the whole table, so a taken id would fail the insert anyway.
    if (row('SELECT id FROM expenses WHERE id=?', [$id])) {
        throw new ApiError('That expense is already there.', 409);
    }
    //this inserts the row with its old id, which is what makes this an undo and not a new expense.
    q(
        'INSERT INTO expenses (id, shop_id, category, note, amount, expense_date, created_by) VALUES (?,?,?,?,?,?,?)',
        [$id, $shopId, $category, $note, $amount, $when, $ctx['user']['name']]
    );
    //this writes the audit entry for the undo.
    log_audit($ctx, 'Expense restored', EXPENSE_CATEGORIES[$category] . " · ₱$amount");
    //this returns the restored row.
    return ['expense' => expense_json(expense_row($id, $shopId))];
}
?>