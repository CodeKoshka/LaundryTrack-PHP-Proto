//this file runs only on login.php (not inside the app shell), and it controls three cards.
//this covers the sign in form, the first time owner setup and the temporary control panel (rename the shop or wipe the database).
//this file has its own small send() and does not use api.js, because the login page has no shell and nobody is signed in yet.
//this js part is ayos na dito, ako na bahala sa php (api.php) pati sa mga action name tulad ng auth.login at auth.setup.

//this is the csrf token, same idea as in api.js: it starts from the csrf meta tag and is updated from successful answers.
let csrf = document.querySelector('meta[name="csrf"]')?.content || ''
//this is a short helper for queryselector, with the whole document as the default root.
const $ = (s, r = document) => r.querySelector(s)

//this posts json to api.php?a=action and never throws. it always returns a plain object (ok, status, code, data and error).
//this means the code below only checks r.ok and shows r.error when something went wrong.
async function send (action, body) {
  let res
  //this sends the request. same-origin sends the session cookie, and the csrf token goes in a header to protect the post.
  try {
    res = await fetch('api.php?a=' + action, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body || {})
    })
  } catch {
    //this runs when the server cannot be reached. the error has two lines on purpose: the first line is the title.
    //this rest of the message is the detail (showerror splits it on the new line).
    return {
      ok: false,
      error:
        "Can't reach the server\nCheck that Apache and MySQL are running in XAMPP."
    }
  }
  //this tries to read the json body. data stays an empty object when the body is not json (a php error page, for example).
  let data = {}
  try {
    data = await res.json()
  } catch {
    //this means the body was not json, so ignore it and use the generic error below.
  }
  //this only keeps a new csrf token from successful answers, so a failed request cannot overwrite a good token.
  if (res.ok && data.csrf) csrf = data.csrf
  //this builds the result for the caller. when php sends no error text, the fallback is a two line message (title, then detail).
  return {
    ok: res.ok,
    status: res.status,
    code: data.code,
    data,
    error: data.error || 'Something went wrong\nTry again.'
  }
}

//this fills an alert box with a message. the first line becomes the bold title (.alert-title).
//this joins the other lines into the detail text (.alert-text), then the box is shown. it does nothing when the box does not exist on the page.
function showError (box, message) {
  if (!box) return
  const [title, ...rest] = String(message).split('\n')
  $('.alert-title', box).textContent = title
  $('.alert-text', box).textContent = rest.join(' ')
  box.hidden = false
}

//this grabs the three main cards by id. php only prints the parts that apply, so any of them can be missing (null).
//this is why each block below first checks that its element exists. ako na bahala sa php kung alin ang ipapakita.
const signinCard = $('#signinCard')
const setupCard = $('#setupCard')
const form = $('#signinForm')

//this is the sign in block. it only runs when the sign in form exists on the page.
if (form) {
  //this is the list of the parts of the form: the alert box, the submit button, and the two inputs.
  const err = $('#signinError')
  const btn = $('#signinBtn')
  const user = $('#username')
  const pass = $('#password')
  //this shows or clears the red message under one input and marks the input as invalid. pass an empty message to clear it.
  const fieldError = (id, msg) => {
    $(`.field-error[data-for="${id}"]`).textContent = msg || ''
    $('#' + id).classList.toggle('is-invalid', !!msg)
  }

  //this is the show or hide password button. it flips the input between type password and text.
  //this also updates the aria-label so screen readers say the right action, and toggles the is-on class for the icon style.
  $('#togglePassword').addEventListener('click', e => {
    const show = pass.type === 'password'
    pass.type = show ? 'text' : 'password'
    e.currentTarget.setAttribute(
      'aria-label',
      show ? 'Hide password' : 'Show password'
    )
    e.currentTarget.classList.toggle('is-on', show)
  })

  //this is the forgot password link. no email is sent in this local version, so it only shows a message.
  //this message tells the person to ask the owner to set a temporary password in settings.
  $('#forgot').addEventListener('click', () => {
    showError(
      err,
      'Ask the shop owner to reset it\nThis local version sends no emails. An owner can set a new temporary password for you in Settings.'
    )
  })

  //this runs when the form is submitted (the sign in button or the enter key). preventdefault stops the normal page reload.
  //this goes in steps: clear old errors, check both fields, lock the button, call auth.login, then go to the app or show the error.
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    err.hidden = true
    fieldError('username', '')
    fieldError('password', '')
    //this flag collects validation problems, so both fields can show their error at the same time.
    let bad = false
    //this username can be a username or an email, and it is trimmed. the password is never trimmed, spaces can be part of it.
    if (!user.value.trim()) {
      fieldError('username', 'Enter your username or email')
      bad = true
    }
    if (!pass.value) {
      fieldError('password', 'Enter your password')
      bad = true
    }
    //this stops here when something is missing, so no request is sent to the server.
    if (bad) return
    //this locks the button and changes its text while waiting, so the person cannot click twice.
    btn.disabled = true
    btn.textContent = 'Signing in...'
    //this remember value is the keep me signed in checkbox. php decides how long the session lasts.
    const r = await send('auth.login', {
      username: user.value.trim(),
      password: pass.value,
      remember: $('#remember').checked
    })
    //this on success goes to app.php with a full page load, so php builds the app with the new session.
    if (r.ok) {
      location.href = 'app.php'
      return
    }
    //this on failure brings the button back, shows the message from the server, then clears the password and puts the cursor back in it.
    //this keeps the username, so only the password needs to be typed again.
    btn.disabled = false
    btn.textContent = 'Sign in'
    showError(err, r.error)
    pass.value = ''
    pass.focus()
  })
}

//this is the first time setup block. it only runs when the setup card exists (php prints it only for the first time setup).
if (setupCard) {
  //this switches between the setup card and the sign in card. only one of them is visible at a time.
  const show = setup => {
    setupCard.hidden = !setup
    signinCard.hidden = setup
  }
  //this is for the two links that move the person between the cards: i already have an account goes to sign in, and back to setup returns.
  //this question mark on backtosetup is there because that link may not exist on the page.
  $('#haveAccount').addEventListener('click', () => show(false))
  $('#backToSetup')?.addEventListener('click', () => show(true))
  const setupForm = $('#setupForm')
  const nameInput = $('#shopName')
  //this runs when the setup form is submitted. only the shop name is needed, php creates the shop and the owner account from it.
  setupForm.addEventListener('submit', async ev => {
    ev.preventDefault()
    const btn = $('#setupBtn')
    const errBox = $('#setupError')
    errBox.hidden = true
    $('.field-error[data-for="shopName"]').textContent = ''
    nameInput.classList.remove('is-invalid')
    //this shop name is required. when it is empty, show the error under the input, mark it red and put the cursor back there.
    if (!nameInput.value.trim()) {
      $('.field-error[data-for="shopName"]').textContent =
        'Enter your shop name'
      nameInput.classList.add('is-invalid')
      nameInput.focus()
      return
    }
    //this is the same as sign in: lock the button while the request is running.
    btn.disabled = true
    btn.textContent = 'Setting up...'
    //this sends only the shop name, php creates everything else.
    const r = await send('auth.setup', { shopName: nameInput.value.trim() })
    //this on success goes to app.php, the same as after a sign in.
    if (r.ok) {
      location.href = 'app.php'
      return
    }
    btn.disabled = false
    btn.textContent = 'Create my shop and owner account'
    showError(errBox, r.error)
    //this code exists means a shop was already created (for example in another tab).
    //this is why the page reloads after 2.5 seconds and shows the sign in card instead.
    if (r.code === 'exists') setTimeout(() => location.reload(), 2500)
  })
  //this puts the cursor in the shop name box when the page opens.
  nameInput.focus()
}

/* ------------------------------------------------------------ control panel */
//this is the temporary control panel on the sign in page: rename the shop or wipe the whole database.
//this is a temporary solution lang para sa prototype at demo, so walang secret key, hindi ito safe for real use.
const controlCard = $('#controlCard')
if (controlCard) {
  //this others is the list of the other cards that exist on the page (sign in and setup). they are hidden while the panel is open.
  const others = [signinCard, setupCard].filter(Boolean)
  //this is the pair of red and green message boxes of the panel.
  const errBox = $('#controlError')
  const okBox = $('#controlOk')
  //this hides both message boxes. it is called before every action, so old messages do not stay.
  const clearMessages = () => {
    errBox.hidden = true
    okBox.hidden = true
  }
  //this remembers which card was showing before the panel opened, so the back button can return to it.
  let before = null

  //this opens the panel. it remembers the visible card, hides the others, shows the panel and resets the confirm box.
  //this also keeps the wipe button disabled. then it asks the server (control.info) for the current shop.
  $('#openControl').addEventListener('click', async () => {
    before = others.find(c => !c.hidden) ?? others[0]
    others.forEach(c => {
      c.hidden = true
    })
    controlCard.hidden = false
    clearMessages()
    $('#ctlConfirm').value = ''
    $('#ctlResetBtn').disabled = true
    const r = await send('control.info', {})
    if (!r.ok) {
      showError(errBox, r.error)
      return
    }
    //this shows the rename form filled with its name when a shop exists. when it does not, it shows the no shop note instead (nothing to rename).
    const shop = r.data.shop
    $('#ctlName').value = shop?.name ?? ''
    $('#ctlNameForm').hidden = !shop
    $('#ctlNoShop').hidden = !!shop
  })

  //this closes the panel and shows the card that was visible before. it falls back to the first card when none was saved.
  $('#controlBack').addEventListener('click', () => {
    controlCard.hidden = true
    ;(before ?? others[0]).hidden = false
  })

  //this renames the shop: it checks the name, sends control.rename and shows a green message with the name the server saved.
  $('#ctlNameForm').addEventListener('submit', async ev => {
    ev.preventDefault()
    clearMessages()
    const name = $('#ctlName').value.trim()
    if (!name) {
      showError(errBox, 'Enter the shop name')
      return
    }
    const r = await send('control.rename', { name })
    if (!r.ok) {
      showError(errBox, r.error)
      return
    }
    $(
      '.alert-text',
      okBox
    ).textContent = `Shop name changed to ${r.data.shop.name}.`
    okBox.hidden = false
  })

  //this is the safety lock for the wipe. the button stays disabled until the box contains exactly the word reset.
  //this word must be typed in capital letters (spaces around it are ignored).
  const confirmInput = $('#ctlConfirm')
  const resetBtn = $('#ctlResetBtn')
  confirmInput.addEventListener('input', () => {
    resetBtn.disabled = confirmInput.value.trim() !== 'RESET'
  })
  //this wipes the database. the typed word is sent to php too, because the disabled button is only a convenience.
  //this is the part where ako na bahala sa php na i-check ulit yung confirm word. on success the page goes back to login.php so it starts fresh.
  resetBtn.addEventListener('click', async () => {
    clearMessages()
    resetBtn.disabled = true
    resetBtn.textContent = 'Wiping...'
    const r = await send('control.reset', {
      confirm: confirmInput.value.trim()
    })
    if (r.ok) {
      location.href = 'login.php'
      return
    }
    //this on failure restores the button label and its disabled state, then shows the error.
    resetBtn.textContent = 'Wipe the database'
    resetBtn.disabled = confirmInput.value.trim() !== 'RESET'
    showError(errBox, r.error)
  })
}
