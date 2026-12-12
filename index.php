<?php
//this file is only a doorway. It has no page of its own, so opening the plain folder address (like localhost/laundrytrack/) lands here first.
//this is the original note: the app lives in app.php, which sends signed-out visitors to login.php.
//this means the full trip for a new visitor is index.php, then app.php, then login.php if nobody is signed in.

//this sends the browser to app.php using a Location header. The browser follows it on its own and the address bar changes.
//this must run before any output is printed, because headers cannot be sent after the first byte of html. That is why there is nothing above it.
header('Location: app.php');
//this stops the script right after the redirect. Without it php would keep running the rest of the file after sending the header.
exit;
?>
