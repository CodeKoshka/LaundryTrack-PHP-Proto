<?php
declare(strict_types=1);

//this turns on strict typing for this file only, so a wrong type passed to a function throws an error instead of being silently converted.

//this loads the shared setup code (config, database, helpers like cfg(), row() and e()) and the session code used below.
require __DIR__ . '/src/bootstrap.php';
require __DIR__ . '/src/auth.php';

//this sends the standard headers for html pages. It has to run before any html is printed, so it stays near the top.
send_page_headers();
//this starts the php session on purpose, because the csrf token created further down has to be stored in the session.
start_session();

//this block sets up the variables the page needs, each with a safe default so the html below never hits an undefined variable.
//this is the shop name shown on the left panel and in the "Sign in to ..." line. Empty means no shop exists yet.
$shopName = '';
//this reads the optional location line from config.php. The second value, '', is the default when the key is missing.
$shopLocation = (string) cfg('shop_location', '');
//this holds the database error text for the error card. It stays null unless the database fails and debug is on.
$dbError = null;
//this becomes true when no shop exists yet. It decides whether the first-run setup card is shown instead of the sign-in card.
$setupNeeded = false;

//this block talks to the database. It is wrapped in try so a stopped MySQL shows a friendly card instead of a white page.
try {
  //this skips the login page for people who are already signed in and sends them straight to the app.
  if (session_ctx()) {
    header('Location: app.php');
    exit;
  }
  //this is meant when there is no shop yet means this is the first run. otherwise the shop's name comes from the database.
  //this has been remove in the newer version.
  //this note is the original one, kept word for word. It seems to say the lookup below was removed in the newer version, so check before editing it.
  //this query takes the oldest shop (sorted by created_at, only one row). row() gives back that row, or null when the shops table is empty.
  $first = row('SELECT name FROM shops ORDER BY created_at ASC LIMIT 1');
  //this is the first-run rule: no shop row at all means the owner still has to do the setup.
  $setupNeeded = $first === null;
  //this reads the name safely. If $first is null the ?? gives '', and the (string) cast keeps the type strict.
  $shopName = (string) ($first['name'] ?? '');
} catch (Throwable $ex) {
  //this runs when the database cannot be reached or the query fails. The technical reason goes to the php error log.
  error_log('LaundryTrack login page: ' . $ex->getMessage());
  //this only keeps the real error text for the screen when debug is on in config.php. Otherwise it stays null so nothing leaks.
  $dbError = cfg('debug') ? $ex->getMessage() : null;
}
//this gets the csrf token of this session. It is printed into a meta tag so login.js can send it with every POST.
$csrf = csrf_token();

//this small helper builds an inline svg icon from path markup and a size. Inline svg means no extra image files and the icon takes the text color.
//this does not escape the paths on purpose. Only the fixed strings from $icons below may be passed in, never user input.
function svg(string $paths, int $size = 20): string
{
  return '<svg class="ic" width="' . $size . '" height="' . $size . '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $paths . '</svg>';
}
//this is the list of icons used on this page: the brand mark, a lock, an eye for the password toggle and an alert circle.
$icons = [
  'brand' => '<path d="M3 6h3"/><path d="M17 6h.01"/><rect width="18" height="20" x="3" y="2" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M12 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5"/>',
  'lock' => '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'eye' => '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  'alert' => '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
];
//this builds the logo and name once and stores it as html. It is printed in several places below, so the markup is written only one time.
$brandMark = '<div class="brand"><span class="brand-icon">' . svg($icons['brand']) . '</span><span class="brand-name">LaundryTrack</span></div>';

//tj luma na to yung system yung bago nasa flutter na basura natong prototype
?>
<!doctype html>
<html lang="en">

<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!--this prints the csrf token for login.js. It is escaped with e() so it can never break out of the attribute.-->
  <meta name="csrf" content="<?= e($csrf) ?>">
  <!--this tells login.js which url is the api, the same idea as in app.php.-->
  <meta name="api" content="api.php">
  <title>Sign in · LaundryTrack</title>
  <link rel="stylesheet" href="assets/css/app.css">
</head>

<body class="login-body">
  <!--this is the whole screen. It is split in two: the left panel (aside) is branding only, the right side (main) holds the cards.-->
  <div class="login">
    <aside class="login-aside">
      <!--this prints the logo at the top of the left panel.-->
      <?= $brandMark ?>
      <div class="login-aside-mid">
        <p class="login-tagline">A clearer day<br>at the shop.</p>
        <p class="login-lead">Orders, expenses, and daily reports.<br>Together in one simple workspace.</p>
        <!--this shop block only shows when a shop exists. On the first run there is no name yet, so the panel stays clean.-->
        <?php if ($shopName !== ''): ?>
          <hr class="divider">
          <p class="strong"><?= e($shopName) ?></p>
          <!--this location line is optional. It only prints when shop_location in config.php is not empty.-->
          <?php if ($shopLocation !== ''): ?>
            <p class="muted"><?= e($shopLocation) ?></p><?php endif; ?>
        <?php endif; ?>
      </div>
      <p class="muted small">Built for your everyday laundry operations.</p>
    </aside>

    <main class="login-main">
      <!--this is a small trick: $ex only exists when the try block above failed, so isset($ex) means the database is down. php keeps a catch variable alive after the catch ends.-->
      <?php if (isset($ex)): ?>
        <!--this error card replaces everything else when the database is down, because nothing can work without it.-->
        <section class="login-card">
          <div class="login-badge"><?= svg($icons['alert'], 24) ?></div>
          <h1 class="login-title center">The database is not reachable</h1>
          <p class="muted center">Open the XAMPP Control Panel and make sure <strong>Apache</strong> and
            <strong>MySQL</strong> are both started. The database is created automatically. If it still fails, check the
            database settings in <code>config.php</code>.</p>
          <!--this shows the raw error text only in debug mode. $dbError is null otherwise, so the line is skipped.-->
          <?php if ($dbError): ?>
            <p class="alert alert-error small"><?= e($dbError) ?></p><?php endif; ?>
          <!--this reloads the page so the check runs again after the person starts MySQL.-->
          <a class="btn btn-outline btn-block" href="login.php">Try again</a>
        </section>
      <?php else: ?>

        <!--this is the way into the temporary control panel card. login.js swaps the visible card when it is clicked.-->
        <div class="login-top"><button type="button" class="btn-text" id="openControl"><?= svg($icons['lock'], 14) ?>
            Control panel</button></div>

        <!--this is the sign-in card. It starts hidden on the first run, so the owner sees the setup card first.-->
        <section class="login-card" id="signinCard" <?= $setupNeeded ? 'hidden' : '' ?>>
          <div class="only-narrow"><?= $brandMark ?></div>
          <h1 class="login-title">Welcome back</h1>
          <p class="muted">Sign in to <?= e($shopName !== '' ? $shopName : 'LaundryTrack') ?>.</p>
          <!--this red box is hidden until login.js has an error to show. The script fills the title and text and removes the hidden attribute.-->
          <div class="alert alert-error" id="signinError" role="alert" hidden>
            <?= svg($icons['alert'], 18) ?>
            <div><strong class="alert-title"></strong>
              <div class="alert-text"></div>
            </div>
          </div>
          <!--this form has novalidate so the browser's own popups stay off. login.js checks the fields and shows its own messages.-->
          <form id="signinForm" novalidate>
            <div class="field">
              <label for="username">Username or email</label>
              <!--this accepts a username or an email as typed. autocapitalize and spellcheck are off so phone keyboards do not change what is typed.-->
              <input class="input" id="username" name="username" autocomplete="username" autocapitalize="none"
                spellcheck="false">
              <!--this empty div is where login.js writes the message for this field. data-for links it to the field name.-->
              <div class="field-error" data-for="username"></div>
            </div>
            <div class="field">
              <label for="password">Password</label>
              <div class="input-wrap">
                <!--this uses current-password so password managers know to fill it.-->
                <input class="input" id="password" name="password" type="password" autocomplete="current-password">
                <!--this eye button switches the field between hidden and visible text. The logic is in login.js.-->
                <button type="button" class="icon-btn input-end" id="togglePassword"
                  aria-label="Show password"><?= svg($icons['eye']) ?></button>
              </div>
              <div class="field-error" data-for="password"></div>
            </div>
            <div class="row between wrap-gap">
              <!--this keep me signed in box starts ticked. login.js reads it when the form is sent.-->
              <label class="check"><input type="checkbox" id="remember" checked> <span>Remember me</span></label>
              <!--this forgot password button has no server action here. login.js decides what it shows.-->
              <button type="button" class="btn-text" id="forgot">Forgot password?</button>
            </div>
            <button class="btn btn-primary btn-block" id="signinBtn" type="submit">Sign in</button>
          </form>
          <hr class="divider">
          <p class="note"><?= svg($icons['lock'], 14) ?><span>For shop staff and owners only. Ask your shop owner if you
              need access.</span></p>
          <!--this back link only exists on the first run, so the person can return from sign in to the setup card.-->
          <?php if ($setupNeeded): ?>
            <button type="button" class="btn-text" id="backToSetup">Back to owner setup</button>
          <?php endif; ?>
        </section>

        <!--this setup card is only printed when there is no shop yet. Once a shop exists it is not even in the html.-->
        <?php if ($setupNeeded): ?>
          <section class="login-card" id="setupCard">
            <div class="only-narrow"><?= $brandMark ?></div>
            <h1 class="login-title">Welcome to LaundryTrack</h1>
            <p class="muted">Let's get your shop ready for its first day.</p>
            <!--this form only has the shop name. The owner account itself comes from default_owner_username and default_owner_password in config.php.-->
            <form id="setupForm" novalidate>
              <div class="field">
                <label for="shopName">Shop name</label>
                <input class="input" id="shopName" name="shopName" maxlength="120" autocomplete="organization"
                  placeholder="For example: Sunshine Laundry">
                <div class="field-error" data-for="shopName"></div>
              </div>
            </form>
            <!--this numbered list is only a visual guide for the first day. It does not do anything.-->
            <ol class="steps">
              <li><span>1</span>Name your shop and create the owner account</li>
              <li><span>2</span>Set your service prices</li>
              <li><span>3</span>Start taking laundry orders</li>
            </ol>
            <div class="alert alert-error" id="setupError" role="alert" hidden>
              <?= svg($icons['alert'], 18) ?>
              <div><strong class="alert-title"></strong>
                <div class="alert-text"></div>
              </div>
            </div>
            <!--this button sits outside the form but still submits it, because the form attribute points to the id setupForm.-->
            <button class="btn btn-primary btn-block" id="setupBtn" type="submit" form="setupForm">Create my shop and owner
              account</button>
            <hr class="divider">
            <!--this note shows the default owner username straight from config.php, so changing it there updates this text too.-->
            <p class="note"><?= svg($icons['lock'], 14) ?><span>For the shop owner only. The first sign-in uses the username
                <strong><?= e((string) cfg('default_owner_username')) ?></strong> and a default password from
                <code>config.php</code>. The app reminds you to change it.</span></p>
            <button type="button" class="btn-text" id="haveAccount">I already have an account</button>
          </section>
        <?php endif; ?>

        <!--this control panel card is always printed but starts hidden. It talks to the control.* actions in api.php.-->
        <!--this is the temporary testing tool from the route table. It works without signing in, so remove it before real use.-->
        <section class="login-card" id="controlCard" hidden>
          <div class="only-narrow"><?= $brandMark ?></div>
          <h1 class="login-title">Control panel</h1>
          <p class="muted">A temporary tool for this prototype. It works without signing in.</p>
          <div class="alert alert-error" id="controlError" role="alert" hidden>
            <?= svg($icons['alert'], 18) ?>
            <div><strong class="alert-title"></strong>
              <div class="alert-text"></div>
            </div>
          </div>
          <!--this blue box shows success messages, like after the shop name is saved.-->
          <div class="alert alert-info" id="controlOk" role="status" hidden>
            <div class="alert-text"></div>
          </div>

          <!--this form renames the shop and sends control.rename.-->
          <form id="ctlNameForm" novalidate>
            <p class="strong">Shop name</p>
            <div class="field">
              <label for="ctlName">Name shown on the sign-in page, the menu and claim slips</label>
              <input class="input" id="ctlName" maxlength="120" autocomplete="off">
            </div>
            <button class="btn btn-primary btn-block" type="submit">Save shop name</button>
          </form>
          <!--this line replaces the form when there is no shop, because there is nothing to rename yet. login.js decides which one is visible.-->
          <p class="muted small" id="ctlNoShop" hidden>There is no shop yet, so there is no name to change.</p>

          <hr class="divider">
          <p class="strong">Reset the database</p>
          <!--this red warning is the reminder that reset is permanent and sends the app back to the first-run setup.-->
          <div class="alert alert-error"><?= svg($icons['alert'], 18) ?>
            <div>This deletes every order, customer, expense, staff account, price and setting. It cannot be undone. The
              app goes back to its first-run setup.</div>
          </div>
          <!--this is the safety lock: the wipe button below stays disabled until RESET is typed here. login.js unlocks it.-->
          <div class="field">
            <label for="ctlConfirm">Type RESET to confirm</label>
            <input class="input" id="ctlConfirm" autocomplete="off" autocapitalize="characters" spellcheck="false">
          </div>
          <button class="btn btn-danger btn-block" id="ctlResetBtn" type="button" disabled>Wipe the database</button>

          <hr class="divider">
          <button type="button" class="btn-text" id="controlBack">Back to sign in</button>
        </section>
      <?php endif; ?>
    </main>
  </div>
  <!--ako na bahala sa php pa ayos nung js part-->
  <!--this loads login.js as a module. It handles the card switching, password toggle, validation, and sending the forms to api.php.-->
  <!--this means the ids in this file (signinForm, setupBtn, ctlResetBtn and so on) are hooks for that script, so renaming one here breaks it.-->
  <script type="module" src="assets/js/login.js"></script>
</body>

</html>
