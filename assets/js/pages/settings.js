/**
 * settings page (hash route #/settings), owner only.
 *
 * what this page does:
 * - Shop: shows the shop name and lets the owner rename it
 * - Services and prices: add, edit and delete the services of the shop, each with a price and a Uses detergent switch
 * - Detergents and soap: add, edit and delete detergent choices with an extra price. Own detergent is built in, always free and always available
 * - Appearance: choose the shop color from 8 swatches or a custom color, preview it and apply it to the whole app
 * - Staff and access: add staff, edit username, email and role, reset a password, turn access off or back on
 * - Your account: edit your own username, email and password, or open the change password dialog
 *
 * functionality rules:
 * - first time setup: until the owner starts or saves any price, only a Set up shop settings card shows and orders use placeholder prices (the prices_set column of the shops table remembers this)
 * - a color needs a contrast of at least 4.5 against white text (WCAG), a lighter color cannot be finished or applied
 * - a custom color is only a draft until Finish is pressed, and the chosen color only becomes the shop color when Apply color is pressed
 * - after a color is applied the server blocks another change for a cooldown, the page counts the minutes down and keeps Apply color disabled meanwhile
 * - usernames have 2 to 30 letters, numbers, dots, dashes or underscores. the email is optional but must look like an email when it is filled
 * - a temporary password has at least 8 characters, it is shown only once and the person is asked to change it after signing in
 * - the signed in owner has no menu on their own row, so nobody can lock themselves out or change their own role
 * - turning access back on always gives the Staff role, even for a former owner
 * - the last remaining service cannot be deleted. deleted services and detergents stay in the database for old orders, so past orders keep their name and price
 * - saving your own account always needs the current password. a new password needs 8 or more characters with letters and numbers
 * - renaming the shop or changing your own username reloads the page after a moment so the menu and the header show the new text
 * - the page refreshes by itself every 15 seconds and only redraws when the data really changed
 *
 * backend calls used: settings.get, settings.staff_add, settings.staff_update, settings.staff_reset_password, settings.service_save, settings.service_delete, settings.detergent_save, settings.detergent_delete, settings.shop_rename, settings.account_update, settings.publish_theme
 */
import { get, post } from '../api.js'
import { S, applyBrand } from '../state.js'
import {
  html,
  $,
  $$,
  icon,
  peso,
  onAct,
  poll,
  plural,
  pageTitle,
  stateCard,
  skeletonCard,
  toast,
  openMenu,
  openDialog,
  confirmDialog,
  copyText,
  setFieldError,
  clearFieldErrors,
  ROLE
} from '../ui.js'

//this the 8 ready made shop colors of the Appearance section, a custom color can be added on top of them
const SWATCHES = [
  '#0E7C86',
  '#1A6FB5',
  '#5B4BB7',
  '#B5446E',
  '#C2410C',
  '#2F7D32',
  '#4B5563',
  '#B42318'
]

/**
 * gives the WCAG contrast ratio of white text on the color hex (written like #0E7C86).
 * 4.5 or more is easy to read, anything lower is too light for white text and the page blocks it.
 */
function contrastWithWhite (hex) {
  //this turns #RRGGBB into one number, hex.slice(1) removes the # first
  const v = parseInt(hex.slice(1), 16)
  //this ch reads one color channel (shift 16 is red, 8 is green, 0 is blue) and converts it from sRGB to linear light, as the WCAG formula says
  const ch = s => {
    const x = ((v >> s) & 255) / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  //this adds the three channels with the WCAG weights to get the luminance of the color, then divides the luminance of white plus 0.05 (that is 1.05) by the luminance of the color plus 0.05
  return 1.05 / (0.2126 * ch(16) + 0.7152 * ch(8) + 0.0722 * ch(0) + 0.05)
}

/**
 * gives back an empty text when the username is fine, otherwise the message to show.
 * rule: 2 to 30 letters, numbers, dots, dashes or underscores. the server checks the same rule again.
 */
const usernameError = v =>
  !v
    ? 'Enter a username'
    : /^[A-Za-z0-9._-]{2,30}$/.test(v)
    ? ''
    : 'Use 2 to 30 letters, numbers, dots, dashes or underscores'
/**
 * the email is optional. an empty box is fine, a filled one must look like name@site.com (no spaces, one @ and a dot after it).
 */
const emailError = v =>
  !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
    ? ''
    : 'Enter a valid email address, or leave it empty'

/**
 * makes a random temporary password of 11 characters for a new staff account or for the Generate button.
 * it uses the secure random generator of the browser (crypto.getRandomValues), never Math.random.
 */
function tempPassword () {
  //this the allowed characters, the letters i l o I L O and the digits 0 and 1 are left out on purpose because they look alike when the password is read out or written down
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  //this gets 10 random numbers from the secure random generator of the browser
  const b = new Uint32Array(10)
  crypto.getRandomValues(b)
  //this every random number picks one character, then one extra digit from 2 to 9 is added at the end so the password always has a number, the total length is 11
  return [...b].map(n => a[n % a.length]).join('') + (2 + (b[0] % 8))
}

/**
 * mount is called by the app's page loader when the user opens #/settings.
 * el is the page container. this function draws into it and returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el) {
  //this block is the state of the page, it lives only in memory
  //this data is the answer of settings.get with the catalog (services and detergents), pricesConfigured, brand and staff, null while loading
  let data = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this started is true when prices were already set or once the owner pressed Set up shop settings, so the setup card does not show again
  let started = S.pricesConfigured
  //this color is the color chosen at the moment (a swatch or a finished custom color), it is not the shop color until Apply color is pressed
  let color = S.brand.primary
  //this draft is a custom color that is still being picked with the color picker and is not finished yet, null when no custom color is being picked
  let draft = null
  //this availableAt is the time when the color may be changed again, it comes from the cooldown seconds that the server sends
  let availableAt = Date.now() + (S.brand.cooldownSeconds || 0) * 1000
  //this lastJson is the last answer as text, used to skip redraws that would change nothing
  let lastJson = ''
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false

  /**
   * loads everything the page needs with one call and redraws the page.
   * quiet = false is a normal load (first open, retry): the chosen color goes back to the saved one and an error is shown on the page.
   * quiet = true is the background refresh every 15 seconds: it keeps what the user is choosing, keeps the old screen if it fails and skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    try {
      //this calls settings.get, ako na bahala sa php nito, dito sa js ayos na basta kumpleto ang catalog, pricesConfigured, brand at staff
      const d = await get('settings.get')
      if (dead) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      data = d
      //this also copies the fresh catalog, the prices flag and the brand into the shared state S, so the other pages (like the order form) see the same lists without loading again
      S.catalog = d.catalog
      S.pricesConfigured = d.pricesConfigured
      S.brand = d.brand
      //this restarts the cooldown clock from what the server says
      availableAt = Date.now() + d.brand.cooldownSeconds * 1000
      //this a normal load resets the chosen color to the saved one, a quiet refresh keeps what the user is choosing
      if (!quiet) color = d.brand.primary
      paint()
    } catch (e) {
      if (dead) return
      if (!quiet || !data) {
        error = e
        data = null
        paint()
      }
    }
  }

  //this minutes left before the color can change again, rounded up, 0 when it is allowed now
  const minutesLeft = () =>
    Math.max(0, Math.ceil((availableAt - Date.now()) / 60000))
  //this colored label for a role: owner soft, rider amber, disabled red and the others plain, an unknown role shows its own text
  const rolePill = r =>
    html`<span
      class="pill ${{
        owner: 'pill-soft',
        staff: '',
        rider: 'pill-amber',
        disabled: 'pill-red',
        customer: ''
      }[r] || ''}"
      >${ROLE[r] || r}</span
    >`

  /**
   * draws the preview and the buttons under the color choices. it is drawn on its own into the box colorLive,
   * so the browser's color picker (which sits outside it) is never rebuilt while someone drags in it.
   * it has two modes:
   * - while a custom color is being picked (draft is set) it shows Finish and Cancel. Finish is disabled when the color is too light
   * - otherwise it shows Apply color. it is disabled when the color is too light, when it already is the shop color, or while the cooldown is running, with a message that says how many minutes are left
   */
  function colorLive () {
    //this is the color that is previewed, the draft while picking, otherwise the chosen color
    const shown = draft ?? color
    //this low is true when white text would be hard to read on the color (contrast under 4.5), it blocks Finish and Apply
    const low = contrastWithWhite(shown) < 4.5
    const wait = minutesLeft()
    //this unchanged is true when the chosen color already is the shop color, applying it again would do nothing, both are compared in capitals because a hex color can be written in any case
    const unchanged = color.toUpperCase() === data.brand.primary.toUpperCase()
    return html`<div class="preview" style="--accent:${shown}">
        <span class="btn btn-primary btn-sm">Primary button</span
        ><span class="pill pill-soft">Highlight</span
        ><span class="strong accent-text">${shown.toUpperCase()}</span>
      </div>
      <!--this warning when the color is too light for white text-->
      ${low
        ? html`<div class="alert alert-error">
            ${icon('error', 18)}
            <div>
              This color is too light for white text. Pick a darker one.
            </div>
          </div>`
        : ''}
      <!--this two sets of buttons, Finish and Cancel while a custom color is being picked, otherwise Apply color with the waiting message-->
      ${draft
        ? html`<div class="row wrap-gap" style="margin-top:12px">
            <button
              type="button"
              class="btn btn-primary"
              data-act="finishColor"
              ${low ? 'disabled' : ''}
            >
              Finish</button
            ><button
              type="button"
              class="btn btn-outline"
              data-act="cancelColor"
            >
              Cancel</button
            ><span class="muted small"
              >Previewing only. Click Finish to use this color.</span
            >
          </div>`
        : html`<div class="row wrap-gap" style="margin-top:12px">
            <button
              class="btn btn-primary"
              data-act="publish"
              ${low || unchanged || wait > 0 ? 'disabled' : ''}
            >
              Apply color
            </button>
            ${wait > 0
              ? html`<span class="muted small"
                  >You can change the color again in
                  ${plural(wait, 'minute', 'minutes')}.</span
                >`
              : ''}
          </div>`}`
  }

  /**
   * draws the whole page from the current state. there are four screens: the error card, the loading skeleton, the first time setup card and the full settings.
   */
  function paint () {
    //this error screen with Retry and a note that no changes were made
    if (error) {
      el.innerHTML = html`<div class="page-head">
          ${pageTitle(
            'Settings',
            'Manage prices, staff access, and how the app looks.'
          )}
        </div>
        <div class="card">
          ${stateCard({
            icon: 'wifiOff',
            error: true,
            retry: true,
            title: "We couldn't load your settings",
            text: error.message,
            footnote: 'No changes were made.'
          })}
        </div>`.toString()
      return
    }
    //this loading screen
    if (!data) {
      el.innerHTML = html`<div class="page-head">
          ${pageTitle(
            'Settings',
            'Manage prices, staff access, and how the app looks.'
          )}
        </div>
        ${skeletonCard()}`.toString()
      return
    }
    //this first time setup, until the owner starts only the setup card shows, orders use placeholder prices until prices are saved
    if (!data.pricesConfigured && !started) {
      el.innerHTML = html`<div class="page-head">
          ${pageTitle(
            'Settings',
            'Manage prices, staff access, and how the app looks.'
          )}
        </div>
        <div class="card">
          ${stateCard({
            icon: 'settings',
            title: 'Set up your shop settings',
            text: 'Set up your services and prices first. Until you do, orders use placeholder prices.'
          })}
          <div class="center" style="padding-bottom:28px">
            <button class="btn btn-primary" data-act="start">
              Set up shop settings
            </button>
          </div>
        </div>`.toString()
      return
    }
    //this cat is the catalog, the services list and the detergents list
    const cat = data.catalog
    //this one row builder for both lists, kind is service or detergent and decides the data-act name (serviceMenu or detergentMenu), sub is the small gray line under the name
    const catRow = (kind, x, sub) => html`<div class="list-row staff-row">
      <div class="grow staff-main">
        <div class="strong">${x.name}</div>
        <div class="muted small">${sub}</div>
      </div>
      <span class="strong">${peso(x.price)}</span>
      <button
        class="icon-btn"
        data-act="${kind}Menu"
        data-id="${x.id}"
        aria-label="Actions for ${x.name}"
      >
        ${icon('dotsV', 20)}
      </button>
    </div>`
    //this renders the full settings: the header with the Audit log link and two columns of cards
    el.innerHTML = html` <div class="page-head">
        ${pageTitle(
          'Settings',
          'Manage prices, staff access, and how the app looks.'
        )}
        <a class="btn btn-outline" href="#/audit"
          >${icon('shield', 18)} <span>Audit log</span></a
        >
      </div>
      <!--this two columns, the left has shop, services, detergents and appearance, the right has staff and your account-->
      <div class="grid cols-2 settings-grid">
        <div class="stack">
          <!--this shop card, the name is shown on the sign in page, the menu and the claim slips, Rename opens a dialog-->
          <section class="card card-pad">
            <div class="row between">
              <div>
                <h2 class="card-title">Shop</h2>
                <div class="muted small">
                  Shown on the sign-in page, the menu and claim slips.
                </div>
              </div>
              <button class="btn btn-outline btn-sm" data-act="editShop">
                ${icon('settings', 16)} Rename
              </button>
            </div>
            <div class="kv" style="margin-top:8px">
              <span class="muted">Shop name</span
              ><span class="strong">${S.shop.name}</span>
            </div>
          </section>
          <!--this services and prices card, one row per service, a service that uses no detergent says so-->
          <section class="card">
            <div class="card-head">
              <div class="grow">
                <h2 class="card-title">Services and prices</h2>
                <p class="muted small">
                  ${data.pricesConfigured
                    ? 'Orders use these prices. Existing orders keep the price they were created with.'
                    : 'These are placeholder prices. Edit them or add your own.'}
                </p>
              </div>
              <button class="btn btn-primary btn-sm" data-act="addService">
                ${icon('plus', 16)} Add service
              </button>
            </div>
            ${cat.services.map(x =>
              catRow(
                'service',
                x,
                x.usesDetergent ? 'Uses detergent' : 'No detergent'
              )
            )}
          </section>
          <!--this detergents card, the first row Own detergent is built in and always free, the others come from the catalog-->
          <section class="card">
            <div class="card-head">
              <div class="grow">
                <h2 class="card-title">Detergents and soap</h2>
                <p class="muted small">
                  An extra charge added to the service price when the shop
                  supplies it.
                </p>
              </div>
              <button class="btn btn-primary btn-sm" data-act="addDetergent">
                ${icon('plus', 16)} Add detergent
              </button>
            </div>
            <div class="list-row staff-row">
              <div class="grow staff-main">
                <div class="strong">Own detergent</div>
                <div class="muted small">
                  The customer brings their own. Always available.
                </div>
              </div>
              <span class="strong">${peso(0)}</span
              ><span class="icon-btn" aria-hidden="true"></span>
            </div>
            ${cat.detergents.map(x =>
              catRow('detergent', x, 'Shop supplies it')
            )}
          </section>
          <!--this appearance card, 8 swatches and a custom color, the preview and the buttons are drawn by colorLive()-->
          <section class="card card-pad">
            <h2 class="card-title">Appearance</h2>
            <p class="muted small" style="margin:4px 0 14px">
              Pick your shop's color. It is used for buttons, highlights, and
              the menu.
            </p>
            <!--this the swatches, the active one has the on style and a check mark, the last round button is the custom color picker-->
            <div class="swatches" role="radiogroup" aria-label="Shop color">
              ${SWATCHES.map(
                c =>
                  html`<button
                    type="button"
                    class="swatch ${c.toLowerCase() === color.toLowerCase()
                      ? 'on'
                      : ''}"
                    style="background:${c}"
                    data-act="swatch"
                    data-color="${c}"
                    role="radio"
                    aria-checked="${c.toLowerCase() === color.toLowerCase()}"
                    aria-label="${c}"
                  >
                    ${c.toLowerCase() === color.toLowerCase()
                      ? icon('check', 18)
                      : ''}
                  </button>`
              )}
              <label class="swatch swatch-custom" title="Custom color"
                >${icon('plus', 18)}<input
                  type="color"
                  id="customColor"
                  value="${draft ?? color}"
              /></label>
            </div>
            <!--this box is redrawn alone while someone drags in the color picker-->
            <div id="colorLive">${colorLive()}</div>
          </section>
        </div>
        <div class="stack">
          <!--this staff card, the signed in owner has no menu on their own row so they cannot lock themselves out-->
          <section class="card">
            <div class="card-head">
              <div class="grow">
                <h2 class="card-title">Staff and access</h2>
                <p class="muted small">
                  ${plural(data.staff.length, 'person', 'people')} can sign in.
                </p>
              </div>
              <button class="btn btn-primary btn-sm" data-act="addStaff">
                ${icon('plus', 16)} Add staff
              </button>
            </div>
            ${data.staff.map(
              u => html`<div class="list-row staff-row">
                <span class="avatar">${u.initials}</span>
                <div class="grow staff-main">
                  <div class="strong">
                    ${u.name}${u.id === S.user.id
                      ? html` <span class="muted small">(you)</span>`
                      : ''}
                  </div>
                  <div class="muted small staff-email">
                    ${u.email || 'No email'}
                  </div>
                </div>
                ${rolePill(u.role)}
                ${u.id === S.user.id
                  ? html`<span class="icon-btn" aria-hidden="true"></span>`
                  : html`<button
                      class="icon-btn"
                      data-act="staffMenu"
                      data-id="${u.id}"
                      aria-label="Actions for ${u.name}"
                    >
                      ${icon('dotsV', 20)}
                    </button>`}
              </div>`
            )}
          </section>
          <!--this account card of the person who is signed in-->
          <section class="card card-pad">
            <h2 class="card-title">Your account</h2>
            <div class="kv" style="margin-top:8px">
              <span class="muted">Username</span
              ><span class="strong">${S.user.username}</span>
            </div>
            <div class="kv">
              <span class="muted">Email</span
              ><span class="strong">${S.user.email || 'Not set'}</span>
            </div>
            <div class="row wrap-gap" style="margin-top:12px">
              <button class="btn btn-outline" data-act="editAccount">
                ${icon('settings', 18)} Edit account
              </button>
              <button class="btn btn-outline" data-act="password">
                ${icon('key', 18)} Change password
              </button>
            </div>
          </section>
        </div>
      </div>`.toString()
  }

  /* ----------------------------------------------------------------- staff */

  /**
   * opens the Add staff dialog (u is null) or the Edit staff dialog (u is a person of the staff list).
   * Add staff: username, optional email and a temporary password (made for the owner, at least 8 characters, to be shared in person).
   * Edit staff: username, optional email and the access, Staff or Owner.
   * errors with a known code show under their own field, all other errors show in the red box at the top of the dialog.
   * after a good save the staff list is replaced with the list that the server returns, and a new account opens the temporary password dialog.
   */
  function staffDialog (u) {
    //this adding is true when no staff member was given, so it is the Add staff form
    const adding = !u
    //this openDialog gives back d, d.el is the dialog element, d.setBusy locks the buttons while saving and d.close closes it, the Save button in the footer submits the form by its id (staffForm)
    const d = openDialog({
      title: adding ? 'Add staff' : 'Edit staff',
      body: html`<form id="staffForm" novalidate>
        <p class="muted small">
          ${adding
            ? 'They sign in with their username (or email) and the temporary password below, then choose their own password.'
            : `Change ${u.username}'s username, email or access.`}
        </p>
        <div class="alert alert-error" id="staffError" hidden>
          ${icon('error', 18)}
          <div class="alert-text"></div>
        </div>
        <div class="field" style="margin-top:12px">
          <label for="sUser">Username</label
          ><input
            class="input"
            id="sUser"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            value="${u?.username ?? ''}"
          />
          <div class="field-help">
            What they type to sign in. Letters, numbers, dots, dashes and
            underscores.
          </div>
          <div class="field-error" data-for="sUser"></div>
        </div>
        <div class="field">
          <label for="sEmail">Email (optional)</label
          ><input
            class="input"
            id="sEmail"
            type="email"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            value="${u?.email ?? ''}"
          />
          <div class="field-error" data-for="sEmail"></div>
        </div>
        <!--this new staff get a temporary password box with a Generate button, existing staff get the Access choice instead, Staff or Owner-->
        ${adding
          ? html`<div class="field">
              <label for="sPass">Temporary password</label>
              <div class="row">
                <input
                  class="input"
                  id="sPass"
                  autocomplete="off"
                  value="${tempPassword()}"
                /><button type="button" class="btn btn-outline btn-sm" data-gen>
                  Generate
                </button>
              </div>
              <div class="field-help">
                At least 8 characters. Share it with them in person.
              </div>
              <div class="field-error" data-for="sPass"></div>
            </div>`
          : html`<div class="field">
              <label>Access</label>
              <div class="seg" id="roleSeg">
                <button
                  type="button"
                  data-role="staff"
                  class="${u.role === 'staff' ? 'on' : ''}"
                >
                  Staff</button
                ><button
                  type="button"
                  data-role="owner"
                  class="${u.role === 'owner' ? 'on' : ''}"
                >
                  Owner
                </button>
              </div>
              <div class="field-help">
                Owners can see expenses, reports, settings, and the audit log.
              </div>
            </div>`}
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        {
          label: adding ? 'Add staff' : 'Save',
          kind: 'primary',
          submit: 'staffForm'
        }
      ]
    })
    //this role is the access chosen in the dialog, only staff or owner can be picked here, turning access off is done from the row menu
    let role = u && u.role === 'owner' ? 'owner' : 'staff'
    //this clicks inside the dialog: the Staff and Owner buttons change the role and Generate makes a new random temporary password
    d.el.addEventListener('click', e => {
      const r = e.target.closest('[data-role]')
      if (r) {
        role = r.dataset.role
        $$('#roleSeg button', d.el).forEach(b =>
          b.classList.toggle('on', b === r)
        )
      }
      if (e.target.closest('[data-gen]'))
        $('#sPass', d.el).value = tempPassword()
    })
    //this save handler, every rule is checked before anything is sent
    $('#staffForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#staffError', d.el)
      box.hidden = true
      const username = $('#sUser', d.el).value.trim()
      const email = $('#sEmail', d.el).value.trim()
      let bad = false
      //this the same username rule as the server, the server checks it again because the browser check can be skipped by anyone
      if (usernameError(username)) {
        setFieldError(d.el, 'sUser', usernameError(username))
        bad = true
      }
      if (emailError(email)) {
        setFieldError(d.el, 'sEmail', emailError(email))
        bad = true
      }
      //this a temporary password needs at least 8 characters, the generated ones have 11
      if (adding && $('#sPass', d.el).value.length < 8) {
        setFieldError(d.el, 'sPass', 'Use at least 8 characters')
        bad = true
      }
      if (bad) return
      d.setBusy(true, 'Saving...')
      try {
        //this add creates the account with settings.staff_add and edit changes it with settings.staff_update, both answer with the whole new staff list, ako na bahala sa php ng dalawang yan
        const res = adding
          ? await post('settings.staff_add', {
              username,
              email,
              password: $('#sPass', d.el).value
            })
          : await post('settings.staff_update', {
              id: u.id,
              username,
              email,
              role
            })
        //this keeps the temporary password so it can be shown after the dialog is closed
        const tempShown = adding ? $('#sPass', d.el).value : ''
        d.close(true)
        //this replaces the staff list in memory with the list from the server and redraws the page
        data.staff = res.staff
        paint()
        toast(adding ? 'Staff account created' : 'Staff details saved')
        //this after adding someone the temporary password is shown once in its own dialog
        if (adding) showTemp(username.toLowerCase(), tempShown)
      } catch (e) {
        d.setBusy(false)
        //this the server sends a code for the known problems, username and email problems show under their own field and anything else goes in the red box at the top of the dialog
        if (e.code === 'username_taken' || e.code === 'bad_username')
          setFieldError(d.el, 'sUser', e.message)
        else if (e.code === 'email_taken' || e.code === 'bad_email')
          setFieldError(d.el, 'sEmail', e.message)
        else {
          $('.alert-text', box).textContent = e.message
          box.hidden = false
        }
      }
    })
  }

  /**
   * shows a temporary password in its own dialog, with a Copy button.
   * the password is shown only once. the database keeps only a hash of it (password_hash in the users table), so a lost password cannot be read again and must be reset.
   * the person is asked to change it after the first sign in.
   */
  function showTemp (name, pass) {
    const d = openDialog({
      title: 'Temporary password',
      body: html`<p class="muted">
          Give this to ${name}. They will be asked to change it after they sign
          in.
        </p>
        <div class="blocked-id" style="margin-top:14px">
          <span class="mono strong grow" style="font-size:18px">${pass}</span
          ><button class="btn btn-outline btn-sm" id="copyTemp">
            ${icon('copy', 16)} Copy
          </button>
        </div>
        <p class="muted small">
          It is shown only once. If it is lost, reset the password again.
        </p>`,
      actions: [{ label: 'Done', kind: 'primary', value: true }]
    })
    //this Copy button, copyText tells if the copy worked so the toast can say it
    $('#copyTemp', d.el).addEventListener('click', async () =>
      toast((await copyText(pass)) ? 'Password copied' : 'Could not copy', {
        kind: 'info'
      })
    )
  }

  /**
   * opens the three dots menu of a staff row: Edit account and access (disabled for people whose access is off), Reset password, and Turn access off (red) or Turn access back on.
   * Reset password and Turn access off ask for confirmation first, Turn access back on does not.
   */
  async function staffMenu (btn) {
    //this finds the person from the data-id of the button, the plus sign turns the text into a number
    const u = data.staff.find(x => x.id === +btn.dataset.id)
    if (!u) return
    //this disabled is true when the access of this person is already off, then Edit is disabled and the menu offers Turn access back on
    const disabled = u.role === 'disabled'
    const v = await openMenu(
      btn,
      [
        { value: 'edit', label: 'Edit account and access', disabled },
        { value: 'reset', label: 'Reset password' },
        disabled
          ? { value: 'enable', label: 'Turn access back on' }
          : { value: 'disable', danger: true, label: 'Turn access off' }
      ],
      { align: 'right' }
    )
    if (v === 'edit') staffDialog(u)
    //this reset password: first a confirmation, then the server makes a new temporary password and the old one stops working right away, the new one is shown once
    if (v === 'reset') {
      const ok = await confirmDialog({
        title: 'Reset password?',
        confirmLabel: 'Reset password',
        body: html`<p class="muted">
          ${u.name} will get a new temporary password. Their old password stops
          working right away.
        </p>`
      })
      if (!ok) return
      try {
        const r = await post('settings.staff_reset_password', { id: u.id })
        showTemp(r.name, r.temporaryPassword)
      } catch (e) {
        toast(e.message, { kind: 'error' })
      }
    }
    //this turn access off or back on, only turning off asks for confirmation, both use staff_update with a new role, pansinin ito, kapag binalik ang access laging staff ang role kahit owner dati
    if (v === 'disable' || v === 'enable') {
      if (v === 'disable') {
        const ok = await confirmDialog({
          title: 'Turn off access?',
          danger: true,
          confirmLabel: 'Turn off',
          body: html`<p class="muted">
            ${u.name} will not be able to use the shop until you turn access
            back on. Their records are kept.
          </p>`
        })
        if (!ok) return
      }
      try {
        //this the server answers with the updated staff list
        data.staff = (
          await post('settings.staff_update', {
            id: u.id,
            role: v === 'disable' ? 'disabled' : 'staff'
          })
        ).staff
        paint()
        toast(
          v === 'disable'
            ? `${u.name}'s access is off`
            : `${u.name}'s access is back on`
        )
      } catch (e) {
        toast(e.message, { kind: 'error' })
      }
    }
  }

  /* ------------------------------------------------ services and detergents */

  /**
   * takes the lists that the server sends back after any add, edit or delete of a service or a detergent.
   * it updates the page data and the shared state S.catalog (the order form reads it), marks the prices as configured and redraws.
   * any change here counts as setting up the prices, like the prices_set column in the database.
   */
  function applyCatalog (r) {
    data.catalog = r.catalog
    data.pricesConfigured = true
    S.catalog = r.catalog
    S.pricesConfigured = true
    paint()
  }

  /**
   * opens the add or edit dialog of a service or a detergent. kind is service or detergent, item is null when adding.
   * rules: the name is required (60 characters at most) and the price cannot be empty, digits only, 6 at most. 0 is allowed for no charge.
   * services also have the Uses detergent switch, it starts on. a detergent price is the extra price added to the service price.
   * saving calls settings.service_save or settings.detergent_save, the server answers with the whole new catalog.
   */
  function catalogDialog (kind, item) {
    //this one dialog serves both lists, isService changes the texts and shows the Uses detergent switch only for services
    const isService = kind === 'service'
    //this adding is true when no item was given, so it is the add form
    const adding = !item
    //this the dialog body is a form (catForm), the red box at the top shows errors that do not belong to one field
    const d = openDialog({
      title: `${adding ? 'Add' : 'Edit'} ${kind}`,
      body: html`<form id="catForm" novalidate>
        <div class="alert alert-error" id="catError" hidden>
          ${icon('error', 18)}
          <div class="alert-text"></div>
        </div>
        <div class="field" style="margin-top:12px">
          <label for="cName">Name</label
          ><input
            class="input"
            id="cName"
            maxlength="60"
            autocomplete="off"
            placeholder="${isService
              ? 'For example: Comforter wash'
              : 'For example: Ariel powder'}"
            value="${item?.name ?? ''}"
          />
          <div class="field-error" data-for="cName"></div>
        </div>
        <div class="field">
          <!--this price box, for a detergent it is the extra price added to the service, 0 is allowed-->
          <label for="cPrice">${isService ? 'Price' : 'Extra price'} (₱)</label>
          <div class="prefix-wrap">
            <span class="prefix">₱</span
            ><input
              class="input num"
              id="cPrice"
              inputmode="numeric"
              autocomplete="off"
              value="${item?.price ?? ''}"
            />
          </div>
          ${isService
            ? ''
            : html`<div class="field-help">
                Added to the service price when this detergent is chosen. Use 0
                for no extra charge.
              </div>`}
          <div class="field-error" data-for="cPrice"></div>
        </div>
        <!--this the switch exists only for services, turn it off for services like dry only, then the order form disables the detergent menu-->
        ${isService
          ? html`<div class="switch-row">
              <div>
                <div class="strong">Uses detergent</div>
                <div class="muted small">
                  Turn this off for services like dry only.
                </div>
              </div>
              <input
                type="checkbox"
                class="switch"
                id="cUses"
                aria-label="Uses detergent"
                ${!item || item.usesDetergent ? 'checked' : ''}
              />
            </div>`
          : ''}
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        {
          label: adding ? `Add ${kind}` : 'Save',
          kind: 'primary',
          submit: 'catForm'
        }
      ]
    })
    //this the price takes digits only, 6 at most
    $('#cPrice', d.el).addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6)
    })
    $('#catForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#catError', d.el)
      box.hidden = true
      const name = $('#cName', d.el).value.trim()
      //this the rules below, a name is required and the price cannot be empty, every problem shows under its own field
      const priceText = $('#cPrice', d.el).value
      let bad = false
      if (!name) {
        setFieldError(d.el, 'cName', `Enter the ${kind} name`)
        bad = true
      }
      if (priceText === '') {
        setFieldError(d.el, 'cPrice', 'Enter a price (0 if there is no charge)')
        bad = true
      }
      if (bad) return
      d.setBusy(true, 'Saving...')
      try {
        //this id is undefined for a new item, that is how the server can tell a new item from an edit
        const body = { id: item?.id, name, price: parseInt(priceText, 10) }
        //this only services have the Uses detergent switch
        if (isService) body.usesDetergent = $('#cUses', d.el).checked
        //this the endpoint name is built from the kind, settings.service_save or settings.detergent_save, ako na bahala sa php ng dalawang yan
        const r = await post(`settings.${kind}_save`, body)
        d.close(true)
        applyCatalog(r)
        toast(adding ? `${name} added` : `${name} saved`)
      } catch (e) {
        d.setBusy(false)
        $('.alert-text', box).textContent = e.message
        box.hidden = false
      }
    })
    //this puts the cursor in the name box
    $('#cName', d.el).focus()
  }

  /**
   * opens the three dots menu of a service or a detergent row: Edit and Delete (in red).
   * the last remaining service cannot be deleted, the shop always needs at least one.
   */
  async function catalogMenu (kind, btn) {
    //this picks the list that belongs to the kind
    const list =
      kind === 'service' ? data.catalog.services : data.catalog.detergents
    const item = list.find(x => x.id === +btn.dataset.id)
    if (!item) return
    const v = await openMenu(
      btn,
      [
        { value: 'edit', label: `Edit ${kind}` },
        {
          value: 'delete',
          danger: true,
          label: `Delete ${kind}`,
          //this the last remaining service cannot be deleted, detergents can all be deleted because Own detergent is always there
          disabled: kind === 'service' && list.length <= 1
        }
      ],
      { align: 'right' }
    )
    if (v === 'edit') catalogDialog(kind, item)
    if (v === 'delete') deleteItem(kind, item)
  }

  /**
   * asks for confirmation and then deletes a service or a detergent.
   * the item is not really erased, the database keeps it with active set to 0, so it is no longer offered on new orders but past orders keep its name and price.
   */
  async function deleteItem (kind, item) {
    const ok = await confirmDialog({
      title: `Delete ${kind}?`,
      danger: true,
      confirmLabel: 'Delete',
      body: html`<p class="muted">${item.name} · ${peso(item.price)}</p>
        <div class="alert alert-error">
          ${icon('warn', 18)}
          <div>
            It will no longer be offered on new orders. Past orders keep its
            name and the price they were made with.
          </div>
        </div>`
    })
    if (!ok) return
    try {
      //this the server hides the item and answers with the new lists, the page shows them
      applyCatalog(await post(`settings.${kind}_delete`, { id: item.id }))
      toast(`${item.name} deleted`)
    } catch (e) {
      toast(e.message, { kind: 'error' })
    }
  }

  /* --------------------------------------------------------------- shop name */

  /**
   * opens the Rename shop dialog. the name is required (120 characters at most).
   * after saving, the page reloads because the menu and the header read the shop name only when the app loads.
   */
  function shopDialog () {
    const d = openDialog({
      title: 'Rename shop',
      width: 420,
      body: html`<form id="shopForm" novalidate>
        <div class="alert alert-error" id="shopError" hidden>
          ${icon('error', 18)}
          <div class="alert-text"></div>
        </div>
        <div class="field" style="margin-top:12px">
          <label for="shopNameInput">Shop name</label
          ><input
            class="input"
            id="shopNameInput"
            maxlength="120"
            autocomplete="organization"
            value="${S.shop.name}"
          />
          <div class="field-error" data-for="shopNameInput"></div>
        </div>
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        { label: 'Save', kind: 'primary', submit: 'shopForm' }
      ]
    })
    $('#shopForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#shopError', d.el)
      box.hidden = true
      const name = $('#shopNameInput', d.el).value.trim()
      if (!name) {
        setFieldError(d.el, 'shopNameInput', 'Enter the shop name')
        return
      }
      d.setBusy(true, 'Saving...')
      try {
        //this renames the shop, ako na bahala sa php nito
        await post('settings.shop_rename', { name })
        d.close(true)
        toast('Shop name changed')
        //this the page reloads after 0.8 seconds so the toast can be seen first, the menu and the header only read the shop name when the app loads
        setTimeout(() => location.reload(), 800)
      } catch (e) {
        d.setBusy(false)
        $('.alert-text', box).textContent = e.message
        box.hidden = false
      }
    })
    //this selects the old name so typing replaces it
    $('#shopNameInput', d.el).select()
  }

  /* ----------------------------------------------------------- owner account */

  /**
   * opens the Edit account dialog of the signed in owner: username, optional email, optional new password with confirmation, and the current password.
   * rules: the current password is always required to save. a new password needs 8 or more characters with at least one letter and one number, and must match the confirmation.
   * leaving the new password empty keeps the old one. after saving, the page reloads so the menu and the sidebar show the new username.
   */
  function accountDialog () {
    //this u is the signed in owner taken from the shared state
    const u = S.user
    const d = openDialog({
      title: 'Edit account',
      width: 440,
      body: html`<form id="acctForm" novalidate>
        <p class="muted small">
          Change your username, email or password. Enter your current password
          to save.
        </p>
        <div class="alert alert-error" id="acctError" hidden>
          ${icon('error', 18)}
          <div class="alert-text"></div>
        </div>
        <div class="field" style="margin-top:12px">
          <label for="aUser">Username</label
          ><input
            class="input"
            id="aUser"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            value="${u.username}"
          />
          <div class="field-help">What you type to sign in.</div>
          <div class="field-error" data-for="aUser"></div>
        </div>
        <div class="field">
          <label for="aEmail">Email (optional)</label
          ><input
            class="input"
            id="aEmail"
            type="email"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            value="${u.email ?? ''}"
          />
          <div class="field-help">You can also sign in with it.</div>
          <div class="field-error" data-for="aEmail"></div>
        </div>
        <div class="field">
          <label for="aNew">New password (optional)</label
          ><input
            class="input"
            id="aNew"
            type="password"
            autocomplete="new-password"
          />
          <div class="field-help">
            Leave blank to keep your password. Use at least 8 characters with
            letters and numbers.
          </div>
          <div class="field-error" data-for="aNew"></div>
        </div>
        <div class="field">
          <label for="aConfirm">Confirm new password</label
          ><input
            class="input"
            id="aConfirm"
            type="password"
            autocomplete="new-password"
          />
          <div class="field-error" data-for="aConfirm"></div>
        </div>
        <div class="field">
          <!--this the current password is always needed to save, even for a small change like the email-->
          <label for="aCurrent">Current password</label
          ><input
            class="input"
            id="aCurrent"
            type="password"
            autocomplete="current-password"
          />
          <div class="field-error" data-for="aCurrent"></div>
        </div>
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        { label: 'Save changes', kind: 'primary', submit: 'acctForm' }
      ]
    })
    $('#acctForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#acctError', d.el)
      box.hidden = true
      //this tiny reader for the value of an input by its id
      const v = id => $('#' + id, d.el).value
      //this the passwords (nw, cf, cur) are not trimmed on purpose because spaces can be part of a password
      const username = v('aUser').trim(),
        email = v('aEmail').trim(),
        nw = v('aNew'),
        cf = v('aConfirm'),
        cur = v('aCurrent')
      let bad = false
      //this same username rule as in the staff dialog
      if (usernameError(username)) {
        setFieldError(d.el, 'aUser', usernameError(username))
        bad = true
      }
      if (emailError(email)) {
        setFieldError(d.el, 'aEmail', emailError(email))
        bad = true
      }
      //this the new password rule, at least 8 characters with a letter and a number, it is checked only when something was typed, and then the confirmation must match
      if (nw && (nw.length < 8 || !/[A-Za-z]/.test(nw) || !/\d/.test(nw))) {
        setFieldError(
          d.el,
          'aNew',
          'Use at least 8 characters with letters and numbers'
        )
        bad = true
      } else if (nw && cf !== nw) {
        setFieldError(d.el, 'aConfirm', 'The passwords do not match')
        bad = true
      }
      //this the current password is always required
      if (!cur) {
        setFieldError(d.el, 'aCurrent', 'Enter your current password to save')
        bad = true
      }
      if (bad) return
      d.setBusy(true, 'Saving...')
      try {
        //this newPassword goes as empty text when the owner does not want to change it, the server must read empty as keep the old password, ako na bahala sa php dyan
        await post('settings.account_update', {
          username,
          email,
          newPassword: nw,
          currentPassword: cur
        })
        d.close(true)
        toast('Account updated')
        //this reload after 0.8 seconds so the toast is seen first, the menu and the sidebar only read the username when the app loads
        setTimeout(() => location.reload(), 800)
      } catch (e) {
        d.setBusy(false)
        //this a wrong current password shows under that field, the other known codes show under their own field and anything unknown goes in the red box
        if (e.code === 'wrong_password')
          setFieldError(d.el, 'aCurrent', e.message)
        else if (e.code === 'username_taken' || e.code === 'bad_username')
          setFieldError(d.el, 'aUser', e.message)
        else if (e.code === 'email_taken' || e.code === 'bad_email')
          setFieldError(d.el, 'aEmail', e.message)
        else {
          $('.alert-text', box).textContent = e.message
          box.hidden = false
        }
      }
    })
    //this puts the cursor in the username box
    $('#aUser', d.el).focus()
  }

  /* ---------------------------------------------------------------- events */

  //this onAct handles every data-act button of the page, the names here match the data-act attributes in the templates above
  const off = onAct(el, {
    //this Set up shop settings button, it hides the setup card and shows the real settings so the placeholder prices can be edited
    start: () => {
      started = true
      paint()
    },
    retry: () => {
      error = null
      load()
    },
    //this null means the dialog opens in Add mode
    addStaff: () => staffDialog(null),
    staffMenu,
    addService: () => catalogDialog('service', null),
    addDetergent: () => catalogDialog('detergent', null),
    serviceMenu: b => catalogMenu('service', b),
    detergentMenu: b => catalogMenu('detergent', b),
    editAccount: accountDialog,
    editShop: shopDialog,
    //this the Change password dialog lives somewhere else in the app, so this page only sends a window event named change-password and the app listens for it
    password: () => window.dispatchEvent(new Event('change-password')),
    //this clicking a swatch chooses that color and drops any custom draft, nothing is published yet
    swatch: b => {
      color = b.dataset.color
      draft = null
      paint()
    },
    //this Finish accepts the custom color as the chosen color, it is still not the shop color until Apply color
    finishColor: () => {
      if (!draft) return
      color = draft
      draft = null
      paint()
    },
    //this Cancel throws the draft away and goes back to the chosen color
    cancelColor: () => {
      draft = null
      paint()
    },
    //this Apply color sends the chosen color to the server, which saves it as the shop color and starts the cooldown, then applyBrand paints the whole app with it right away, the button stays locked during the request
    publish: async b => {
      b.disabled = true
      try {
        const r = await post('settings.publish_theme', { primary: color })
        S.brand = r.brand
        data.brand = r.brand
        availableAt = Date.now() + r.brand.cooldownSeconds * 1000
        applyBrand(r.brand.primary)
        paint()
        toast('Shop color applied')
      } catch (e) {
        b.disabled = false
        toast(e.message, { kind: 'error' })
      }
    }
  })
  el.addEventListener('input', e => {
    //this dragging in the color picker only previews, the page is not redrawn, only the box colorLive is, so the picker stays open until Finish is pressed
    if (e.target.id === 'customColor') {
      draft = e.target.value.toUpperCase()
      $('#colorLive', el).innerHTML = colorLive().toString()
    }
  })

  //this first draw shows the skeleton right away
  paint()
  //this first real load
  await load()
  //this quiet refresh every 15 seconds so changes made by another owner appear by themselves
  const stop = poll(() => load(true), 15000)
  //this every 30 seconds the page is redrawn so the minutes left of the color cooldown count down, it is skipped while a custom color is being picked so the open color picker never closes, and it keeps running until one minute after the cooldown has ended
  const tick = setInterval(() => {
    if (data && draft === null && availableAt > Date.now() - 60000) paint()
  }, 30000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling and the clock, and removes the click listeners
  return () => {
    dead = true
    stop()
    off()
    clearInterval(tick)
  }
}
