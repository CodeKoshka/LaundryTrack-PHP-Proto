//this is the main file of the app after sign in (app.php loads it as a module). it builds the shell (sidebar, top bar and the
//bottom menu on phones), shows the banners, handles the account menu and the change password dialog,
//and loads one screen at a time based on the url hash.
//it also keeps the app fresh: every 30 seconds it asks the server again, so role, prices, brand color and subscription
//changes show up without a reload.
//ayos na yung js part dito, ako na bahala sa php: dapat ibalik ng auth.me ang user, shop, catalog, brand, config, csrf
//at blocked (kung naka-block ang account).

import { get, post, setCsrf, connection } from './api.js'
import { S, applyBrand, go } from './state.js'
import {
  html,
  $,
  $$,
  icon,
  onAct,
  openMenu,
  openDialog,
  closeMenu,
  toast,
  fmtLongDayYear,
  plural,
  copyText,
  setFieldError,
  clearFieldErrors,
  stateCard
} from './ui.js'

//this is the root element where everything is drawn. its class is empty on the error and blocked screens, and app for the normal layout.
const app = document.getElementById('app')

//this is the route table. the url hash (like #/orders/12/edit) is tested against each pattern and the first match wins.
//every pattern starts with ^ and ends with $, so they do not overlap and the order does not matter for matching.
//re is the pattern (its capture groups, like the order id, are passed to the screen), mod is the screen file that is loaded
//only when needed, nav is the menu item to highlight, crumb is the text in the top bar, hidenav hides the phone bottom
//menu on form screens (more room for the form), and owner means only the owner role can open it, anyone else goes back to /orders.
//pag may bagong screen, dagdag lang dito at sa nav list sa baba (kung kailangan sa menu).
const ROUTES = [
  {
    re: /^\/orders\/new$/,
    mod: './pages/order-form.js',
    nav: 'orders',
    crumb: 'Orders / New order',
    hideNav: true
  },
  {
    re: /^\/orders\/(\d+)\/edit$/,
    mod: './pages/order-form.js',
    nav: 'orders',
    crumb: 'Orders / Edit order',
    hideNav: true
  },
  {
    re: /^\/orders\/(\d+)\/slip$/,
    mod: './pages/claim-slip.js',
    nav: 'orders',
    crumb: 'Orders / Claim slip'
  },
  {
    re: /^\/orders\/(\d+)$/,
    mod: './pages/order-details.js',
    nav: 'orders',
    crumb: 'Orders / Order details'
  },
  {
    re: /^\/orders$/,
    mod: './pages/orders.js',
    nav: 'orders',
    crumb: 'Orders'
  },
  {
    re: /^\/customers$/,
    mod: './pages/customers.js',
    nav: 'customers',
    crumb: 'Customers'
  },
  {
    re: /^\/expenses$/,
    mod: './pages/expenses.js',
    nav: 'expenses',
    crumb: 'Expenses',
    owner: true
  },
  {
    re: /^\/reports$/,
    mod: './pages/reports.js',
    nav: 'reports',
    crumb: 'Reports',
    owner: true
  },
  {
    re: /^\/settings$/,
    mod: './pages/settings.js',
    nav: 'settings',
    crumb: 'Settings',
    owner: true
  },
  {
    re: /^\/audit$/,
    mod: './pages/audit.js',
    nav: 'settings',
    crumb: 'Settings / Audit log',
    owner: true
  }
]

//this is the menu list, used by both the sidebar (desktop) and the bottom bar (phone). id links to the nav value of a route,
//icon is a name from the icon set in ui.js, and path is the hash link. items with owner: true are only for the owner.
const NAV = [
  { id: 'orders', label: 'Orders', icon: 'orders', path: '/orders' },
  {
    id: 'customers',
    label: 'Customers',
    icon: 'customers',
    path: '/customers'
  },
  {
    id: 'expenses',
    label: 'Expenses',
    icon: 'expenses',
    path: '/expenses',
    owner: true
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: 'reports',
    path: '/reports',
    owner: true
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'settings',
    path: '/settings',
    owner: true
  }
]

//this filters the menu by role: the owner sees everything, everyone else only sees the items without owner: true.
//hiding the menu is not security, route() blocks it too, and ako na bahala sa php na i-check ulit ang role sa bawat action.
const navItems = () => NAV.filter(n => !n.owner || S.user.role === 'owner')

/* ------------------------------------------------------------------ boot */

//this runs once when the page loads. it asks the server who is signed in (auth.me), stops on a blocked account,
//draws the shell, starts the listeners and shows the first screen.
async function boot () {
  let me
  try {
    me = await get('auth.me')
  } catch (e) {
    //this runs when auth.me fails (for example the server is off). the whole page becomes an error card
    //with a try again button that reloads the page.
    //this removes the app layout class, so the error card sits centered on its own.
    app.className = ''
    app.innerHTML = html`<div class="blocked">
      ${stateCard({
        icon: 'wifiOff',
        title: "We couldn't open LaundryTrack",
        text: e.message,
        error: true,
        retry: true
      })}
    </div>`.toString()
    //this connects the try again button of the card (the card comes from statecard in ui.js).
    $('[data-act="retry"]', app)?.addEventListener('click', () =>
      location.reload()
    )
    return
  }
  //this gives api.js the csrf token from auth.me, so the next post requests are accepted.
  setCsrf(me.csrf)
  //user and config are saved first, because the blocked screen needs the account id even when the account is blocked.
  S.user = me.user
  S.config = me.config
  //this stops here for a blocked account (for example the subscription ended) and shows the blocked screen instead of the app.
  if (me.blocked) return renderBlocked(me)
  //this saves the rest of the data (shop, catalog, brand) into the shared state, then the shell is drawn once.
  applyMe(me)
  renderShell()
  //hashchange fires when the person clicks a menu link or uses the back button, and route() loads the matching screen.
  window.addEventListener('hashchange', route)
  //connection is the event that api.js sends when the server becomes reachable or unreachable.
  window.addEventListener('connection', onConnection)
  //change-password is an event that the settings screen fires when the person clicks change password there.
  window.addEventListener('change-password', changePasswordDialog)
  //this draws the first screen right away.
  route()
  //this asks the server again every 30 seconds (refreshme skips it while the tab is hidden).
  setInterval(refreshMe, 30000)
}

//this copies the server answer into the shared state and repaints the brand color. it is used at start-up and on every refresh.
//config is not copied here, boot() reads it once at start-up.
function applyMe (me) {
  S.user = me.user
  S.shop = me.shop
  S.catalog = me.catalog
  S.pricesConfigured = me.pricesConfigured
  S.brand = me.brand
  applyBrand(me.brand.primary)
}

/**
 * this keeps prices, color, role and subscription up to date while the page stays open.
 * it runs every 30 seconds and does nothing while the tab is hidden.
 */
async function refreshMe () {
  //this skips the check while the tab is in the background, to save requests.
  if (document.hidden) return
  try {
    const me = await get('auth.me')
    //when the account just got blocked, reload so boot() shows the blocked screen.
    if (me.blocked) return location.reload()
    //this remembers if the role changed. the state is updated first, then the page reloads when it did,
    //because the menu and the allowed screens were built from the old role.
    const roleChanged = me.user.role !== S.user.role
    applyMe(me)
    if (roleChanged) return location.reload()
    //this redraws only the banners (trial days, temporary password), the rest of the page does not need to be rebuilt.
    renderBanners()
  } catch {
    //this ignores the error while offline, the connection banner already tells the person.
  }
}

/* --------------------------------------------------------------- blocked */

//this draws the blocked screen: a card with the title and text from the server (me.blocked), the account id with a copy button
//(so the person can send it to whoever manages the shop), and a sign out button. nothing else is loaded.
function renderBlocked (me) {
  app.className = ''
  app.innerHTML = html`<div class="blocked">
    <div class="card card-pad blocked-card">
      <div class="state-icon is-error">${icon('lock', 22)}</div>
      <h1 class="blocked-title">${me.blocked.title}</h1>
      <p class="muted">${me.blocked.text}</p>
      <div class="blocked-id">
        <span class="muted small">Account ID</span
        ><span class="mono strong">${me.user.id}</span>
        <button class="btn btn-outline btn-sm" id="copyId">
          ${icon('copy', 16)} Copy
        </button>
      </div>
      <button class="btn btn-primary btn-block" id="blockedOut">
        ${icon('logout', 18)} Sign out
      </button>
    </div>
  </div>`.toString()
  //this copies the account id and shows a small message. copytext falls back to an older method when the clipboard is blocked.
  $('#copyId').addEventListener('click', async () => {
    toast(
      (await copyText(String(me.user.id)))
        ? 'Account ID copied'
        : 'Could not copy',
      { kind: 'info' }
    )
  })
  //this is the sign out button of the blocked screen.
  $('#blockedOut').addEventListener('click', signOut)
}

//this tells the server to end the session, then goes to login.php. when the request fails the person still leaves.
async function signOut () {
  try {
    await post('auth.logout')
  } catch {
    //this ignores the error and leaves anyway.
  }
  location.href = 'login.php'
}

/* ----------------------------------------------------------------- shell */

//this draws the permanent layout once: the sidebar (desktop), the top bar with the breadcrumb and today's date (desktop),
//the app bar (phone), the banner area, the main view where screens are placed, and the bottom menu (phone).
//css decides which parts show at which screen width. the pieces that change later (crumb, banners, view)
//are filled by other functions. the shop location is shown under the shop name only when it is set.
function renderShell () {
  const u = S.user
  app.className = 'app'
  app.innerHTML = html` <aside class="sidebar">
      <a class="brand" href="#/orders"
        ><span class="brand-icon">${icon('brand')}</span
        ><span class="brand-name">LaundryTrack</span></a
      >
      <div class="shop-box">
        <span class="strong">${S.shop.name}</span>${S.config.shopLocation
          ? html`<span class="muted small">${S.config.shopLocation}</span>`
          : ''}
      </div>
      <nav class="nav" aria-label="Main">
        ${navItems().map(
          n =>
            html`<a class="nav-item" data-nav="${n.id}" href="#${n.path}"
              >${icon(n.icon)}<span>${n.label}</span></a
            >`
        )}
      </nav>
      <button class="account" data-act="account">
        <span class="avatar">${u.initials}</span
        ><span class="account-text"
          ><span class="strong">${u.name}</span
          ><span class="muted small">${u.roleLabel}</span></span
        >${icon('up', 18)}
      </button>
    </aside>
    <div class="main-col">
      <header class="topbar">
        <span class="crumb" id="crumb"></span
        ><span class="muted small" id="today"
          >${fmtLongDayYear(new Date())}</span
        >
      </header>
      <header class="appbar">
        <a class="brand" href="#/orders"
          ><span class="brand-icon">${icon('brand')}</span
          ><span class="brand-text"
            ><span class="brand-name">LaundryTrack</span
            ><span class="muted small shop-line">${S.shop.name}</span></span
          ></a
        >
        <button
          class="avatar avatar-btn"
          data-act="account"
          aria-label="Account"
        >
          ${u.initials}
        </button>
      </header>
      <div id="banners"></div>
      <main id="view" tabindex="-1"></main>
    </div>
    <nav class="bottom-nav" aria-label="Main">
      ${navItems().map(
        n =>
          html`<a class="bn-item" data-nav="${n.id}" href="#${n.path}"
            >${icon(n.icon, 22)}<span>${n.label}</span></a
          >`
      )}
    </nav>`.toString()
  //this uses event delegation: one click listener on the root handles every element with data-act, even ones drawn later.
  //account opens the account menu (the sidebar button and the phone avatar), changepassword is the button inside the temporary password banner.
  onAct(app, {
    account: el => accountMenu(el),
    changePassword: () => changePasswordDialog()
  })
  //this draws the banners for the first time.
  renderBanners()
}

//this opens the small menu on the account button: name and email (or the role when there is no email), change password and sign out.
//it waits for the choice. above is true when the button is the sidebar one, because it sits at the bottom and the menu must open upward.
async function accountMenu (anchor) {
  const u = S.user
  const choice = await openMenu(
    anchor,
    [
      {
        header: true,
        html: html`<span class="strong">${u.name}</span><br /><span
            class="muted small"
            >${u.email || u.roleLabel}</span
          >`
      },
      {
        value: 'password',
        html: html`<span class="menu-row"
          >${icon('key', 18)} Change password</span
        >`
      },
      {
        value: 'out',
        html: html`<span class="menu-row">${icon('logout', 18)} Sign out</span>`
      }
    ],
    {
      align: 'right',
      minWidth: 230,
      above: anchor.classList.contains('account')
    }
  )
  if (choice === 'password') changePasswordDialog()
  if (choice === 'out') signOut()
}

//this builds the banners at the top of the page from the current state. it rebuilds the whole box every time,
//so it is safe to call whenever something changes.
//1) offline warning, or a short back online notice. 2) temporary password reminder. 3) owner only: the trial or subscription ends in 5 days or less.
function renderBanners () {
  const box = $('#banners')
  if (!box) return
  const parts = []
  //this shows the warning while the server cannot be reached, and a short green notice for 4 seconds after it comes back.
  if (!connection.online) {
    parts.push(
      html`<div class="banner banner-warn">
        ${icon('wifiOff', 18)}
        <div>
          <strong>Can't reach the server</strong>
          <div class="small">
            Check that Apache and MySQL are running in XAMPP. Changes cannot be
            saved until it is back.
          </div>
        </div>
      </div>`
    )
  } else if (flashReconnected) {
    parts.push(
      html`<div class="banner banner-ok">
        ${icon('ok', 18)}
        <div><strong>Back online</strong></div>
      </div>`
    )
  }
  //this reminds anyone who still has a temporary password (set by an owner reset) to change it.
  //the button is connected through data-act changepassword.
  if (S.user.defaultPassword) {
    parts.push(
      html`<div class="banner banner-warn">
        ${icon('key', 18)}
        <div class="grow">
          <strong>You are using a temporary password.</strong>
          <span>Change it now to keep your account safe.</span>
        </div>
        <button class="btn btn-outline btn-sm" data-act="changePassword">
          Change password
        </button>
      </div>`
    )
  }
  //this is for the owner only. it appears when 5 days or less are left. status trial says your free trial,
  //anything else says your subscription.
  if (S.user.role === 'owner' && S.shop.daysLeft <= 5) {
    const what =
      S.shop.status === 'trial' ? 'Your free trial' : 'Your subscription'
    //when 0 or less is left it says ends today, otherwise it counts the days (plural gives 1 day or 3 days).
    const left = S.shop.daysLeft
    parts.push(
      html`<div class="banner banner-warn">
        ${icon('clock', 18)}
        <div>
          <strong
            >${left <= 0
              ? `${what} ends today.`
              : `${what} ends in ${plural(left, 'day', 'days')}.`}</strong
          >
        </div>
      </div>`
    )
  }
  box.innerHTML = html`${parts}`.toString()
}

//this part makes the back online banner appear for 4 seconds after a reconnect and then hide.
//wasoffline makes sure it only shows after a real outage, not on the first successful request.
let flashReconnected = false
let flashTimer = null
function onConnection (e) {
  //this cancels the timer from an earlier event, so two quick changes do not hide the banner too early.
  clearTimeout(flashTimer)
  //this is true only when the server is back and it was offline before.
  flashReconnected = e.detail === true && wasOffline
  if (e.detail === false) wasOffline = true
  if (flashReconnected) {
    flashTimer = setTimeout(() => {
      flashReconnected = false
      wasOffline = false
      renderBanners()
    }, 4000)
  }
  renderBanners()
}
//this is declared after the function above, but that is fine: onconnection only runs after the whole file is loaded.
let wasOffline = false

/* --------------------------------------------------------------- routing */

//cleanup is the stop function returned by the current screen (it stops polling and removes listeners).
//token is a number that is raised on every navigation, see route() below.
let cleanup = null
let token = 0

//this loads the screen that matches the url hash. steps: clean up the old screen, find the route, check the role,
//update the menu and the top bar, show a loading placeholder, load the screen file, then let it draw itself into the page.
async function route () {
  //this gives this navigation a number. when the person clicks another link before this screen finishes loading,
  //the older call sees it is no longer the latest and stops, so a slow screen can never draw over a newer one.
  const mine = ++token
  //this stops the previous screen first (polling, listeners). the try keeps a broken cleanup from blocking the navigation.
  if (cleanup) {
    try {
      cleanup()
    } catch {
      //this ignores errors from the old screen's cleanup.
    }
    cleanup = null
  }
  //this closes any open dropdown menu.
  closeMenu()
  //this reads the hash without the # (the default is /orders) and drops the ?query part, so only the path is matched.
  const path = (location.hash.replace(/^#/, '') || '/orders').split('?')[0]
  let params = null
  //this finds the first route that matches. the assignment inside find saves the match, so its capture groups can be passed to the screen.
  const r = ROUTES.find(x => (params = path.match(x.re)))
  //an unknown path, or an owner only screen for another role, goes back to /orders.
  //true means replace the history entry, so the back button is not trapped.
  if (!r || (r.owner && S.user.role !== 'owner')) return go('/orders', true)

  //this highlights the menu item of this screen, in the sidebar and in the bottom bar.
  $$('[data-nav]').forEach(a =>
    a.classList.toggle('is-active', a.dataset.nav === r.nav)
  )
  //this updates the breadcrumb in the top bar: the shop name, then the name of the screen.
  $('#crumb').innerHTML = html`<span class="muted">${S.shop.name}</span
    ><span class="crumb-sep">/</span
    ><span class="strong">${r.crumb}</span>`.toString()
  //this hides the phone bottom menu on form screens (create or edit order) to give the form more room.
  app.classList.toggle('hide-bottom-nav', !!r.hideNav)

  //this puts a loading placeholder in the main view and scrolls to the top while the screen file loads.
  const view = $('#view')
  const el = document.createElement('div')
  el.className = 'page'
  el.innerHTML = '<div class="page-loading" aria-hidden="true"></div>'
  view.replaceChildren(el)
  window.scrollTo(0, 0)
  //this loads the screen file only when needed (dynamic import), so the first page load stays small.
  try {
    const mod = await import(r.mod)
    //when another navigation started while the file was loading, stop here and let the newer one win.
    if (mine !== token) return
    //this clears the loading placeholder.
    el.innerHTML = ''
    //this calls the default function of the screen with its container and the url captures (like the order id).
    //when it returns a function, that function becomes the cleanup for the next navigation.
    const c = await mod.default(el, params.slice(1))
    //same check after the screen finished drawing: the person already left, so run this screen's cleanup right away.
    if (mine !== token) {
      if (c) c()
      return
    }
    cleanup = c || null
  } catch (e) {
    //this shows an error card with a try again button that runs route() again. console.error keeps the details for debugging.
    if (mine !== token) return
    console.error(e)
    el.innerHTML = html`<div class="card">
      ${stateCard({
        icon: 'error',
        title: "This screen couldn't open",
        text: e.message || 'Something went wrong.',
        error: true,
        retry: true
      })}
    </div>`.toString()
    $('[data-act="retry"]', el)?.addEventListener('click', route)
  }
}

/* ------------------------------------------------------ change password */

//this makes one password input with a show or hide eye button and an empty error line below it. the id links the label,
//the input, the eye button (data-eye) and the error line (data-for). autocomplete tells the browser and password managers
//if it is the current password or a new one.
function passwordField (id, label, autocomplete) {
  return html`<div class="field">
    <label for="${id}">${label}</label>
    <div class="input-wrap">
      <input
        class="input"
        id="${id}"
        type="password"
        autocomplete="${autocomplete}"
      />
      <button
        type="button"
        class="icon-btn input-end"
        data-eye="${id}"
        aria-label="Show password"
      >
        ${icon('eye')}
      </button>
    </div>
    <div class="field-error" data-for="${id}"></div>
  </div>`
}

//this opens the change password dialog. the form has novalidate because the checking is done in js, so every error looks the same.
//rule for the new password: at least 8 characters with at least one letter and one number, and the confirm box must match.
//the save button lives in the dialog footer but still submits the form (it has submit: 'pwform'), so the enter key works too.
function changePasswordDialog () {
  const d = openDialog({
    title: 'Change password',
    width: 420,
    body: html`<form id="pwForm" novalidate>
      <p class="muted small">
        Use at least 8 characters with letters and numbers.
      </p>
      <div class="alert alert-error" id="pwError" hidden>
        ${icon('error', 18)}
        <div class="alert-text"></div>
      </div>
      ${passwordField('pwCurrent', 'Current password', 'current-password')}
      ${passwordField('pwNew', 'New password', 'new-password')}
      ${passwordField('pwConfirm', 'Confirm new password', 'new-password')}
    </form>`,
    actions: [
      { label: 'Cancel', kind: 'outline', value: false },
      { label: 'Save password', kind: 'primary', submit: 'pwForm' }
    ]
  })
  //d.el is the dialog element, so every lookup below is limited to this dialog.
  const form = $('#pwForm', d.el)
  //this connects each eye button: it flips its input between hidden and visible and changes the icon
  //(innerhtml needs a string, so the icon is turned into text first).
  $$('[data-eye]', d.el).forEach(b =>
    b.addEventListener('click', () => {
      const i = $('#' + b.dataset.eye, d.el)
      const show = i.type === 'password'
      i.type = show ? 'text' : 'password'
      b.innerHTML = icon(show ? 'eyeOff' : 'eye').toString()
    })
  )
  //this runs on save. steps: clear old errors, read the three values, check them, then send the change to the server.
  form.addEventListener('submit', async ev => {
    ev.preventDefault()
    clearFieldErrors(d.el)
    //box is the red alert at the top of the dialog, used for errors that do not belong to one field.
    const box = $('#pwError', d.el)
    box.hidden = true
    //cur, nw and cf are the current, new and confirm values. they are not trimmed, spaces can be part of a password.
    const cur = $('#pwCurrent', d.el).value,
      nw = $('#pwNew', d.el).value,
      cf = $('#pwConfirm', d.el).value
    //this flag collects problems, so every wrong field shows its message at once.
    let bad = false
    //the current password must be filled in. the server checks if it is correct.
    if (!cur) {
      setFieldError(d.el, 'pwCurrent', 'Enter your current password')
      bad = true
    }
    //the new password needs 8 or more characters with at least one letter and one number.
    //the confirm check only runs when the new password itself is valid.
    if (nw.length < 8 || !/[A-Za-z]/.test(nw) || !/\d/.test(nw)) {
      setFieldError(
        d.el,
        'pwNew',
        'Use at least 8 characters with letters and numbers'
      )
      bad = true
    } else if (cf !== nw) {
      setFieldError(d.el, 'pwConfirm', 'The passwords do not match')
      bad = true
    }
    //this stops here when something is wrong, no request is sent.
    if (bad) return
    //this disables the dialog buttons and changes the save label while waiting for the server.
    d.setBusy(true, 'Saving...')
    try {
      //the server checks the current password and saves the new one. a wrong current password comes back with the code wrong_password.
      await post('auth.change_password', {
        currentPassword: cur,
        newPassword: nw
      })
      //on success: close the dialog, show a message, then refresh the account data so the temporary password banner goes away.
      d.close(true)
      toast('Password changed')
      await refreshMe()
    } catch (e) {
      //on failure unlock the dialog. a wrong current password shows under that field, any other error shows in the red box at the top.
      d.setBusy(false)
      if (e.code === 'wrong_password')
        setFieldError(d.el, 'pwCurrent', e.message)
      else {
        $('.alert-text', box).textContent = e.message
        box.hidden = false
      }
    }
  })
}

//this starts the app as soon as the file loads.
boot()
