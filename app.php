<?php
declare(strict_types=1);

//this turns on strict typing for this file only, so a wrong type passed to a function throws an error instead of being silently converted.
//this has to stay the first statement after the opening tag, php refuses declare(strict_types) anywhere else.

//this loads the shared setup code (config reading, database connection and the small helper functions such as e() for escaping html).
require __DIR__ . '/src/bootstrap.php';
//this loads the sign-in and session code. The functions used below, session_ctx() and csrf_token(), come from the src folder.
require __DIR__ . '/src/auth.php';

//this sends the standard headers for html pages before anything is printed (it is the page version of the headers api.php sends for json).
//this has to stay above the html. Once the first character of html goes out, php can no longer send headers or redirect.
send_page_headers();

//this block is the gatekeeper. app.php is the only page that serves the real app, so it checks who is asking before it prints anything.
try {
    //this asks the session code who is signed in. It returns the context (the account and its shop) or an empty value when nobody is signed in.
    $ctx = session_ctx();
} catch (Throwable $ex) {
    //this runs when the check itself breaks, most often because MySQL is not started in XAMPP.
    //this writes the technical reason to the php error log so it can be read later. The visitor does not see it here.
    error_log('LaundryTrack app page: ' . $ex->getMessage());
    //this sends the visitor to login.php. That page runs the same check and shows the friendly "database is not reachable" card.
    header('Location: login.php');
    //this stops the script right after the redirect, otherwise php would carry on and print the app page anyway.
    exit;
}
//this handles the normal signed-out case: nobody is signed in, so send them to the sign-in page and stop.
//this is the rule that keeps the app private. No page content is printed for a visitor without a session.
if (!$ctx) {
    header('Location: login.php');
    exit;
}
//this gets the csrf token that belongs to this session. It is a random secret value that proves a request really came from our own page.
//this token is printed into the meta tag below. The javascript reads it and sends it back on every POST, and api.php checks it with csrf_check().
$csrf = csrf_token();
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <!--this prints the csrf token into a meta tag so the javascript can read it. e() escapes it so it can never break out of the attribute.-->
    <meta name="csrf" content="<?= e($csrf) ?>">
    <!--this tells the javascript which url is the api, so the address lives in one place and is not hardcoded inside app.js.-->
    <meta name="api" content="api.php">
    <title>LaundryTrack</title>
    <link rel="stylesheet" href="assets/css/app.css">
</head>

<body>
    <!--this is the empty mount point. The javascript fills this div with the whole interface, which is why the page looks blank without javascript.-->
    <!--this loading text shows until app.js finishes. aria-live polite lets screen readers announce the change when the app replaces it.-->
    <div id="app" class="app-loading" aria-live="polite">Loading LaundryTrack...</div>
    <!--this message is only shown when the browser has javascript turned off, because the whole app depends on it.-->
    <noscript>
        <p style="padding:24px">LaundryTrack needs JavaScript. Turn it on in your browser and reload this page.</p>
    </noscript>
    <!--ako na bahala sa php pa ayos nung js part-->
    <!--this loads the app's main javascript as an ES module. Modules run after the page is parsed, so #app already exists when it starts.-->
    <script type="module" src="assets/js/app.js"></script>
</body>

</html>
