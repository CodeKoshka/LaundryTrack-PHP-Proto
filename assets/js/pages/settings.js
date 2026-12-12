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

/** wcag contrast of white text on a color. 4.5 or more is easy to read. */
function contrastWithWhite (hex) {
  const v = parseInt(hex.slice(1), 16)
  const ch = s => {
    const x = ((v >> s) & 255) / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 1.05 / (0.2126 * ch(16) + 0.7152 * ch(8) + 0.0722 * ch(0) + 0.05)
}

/** empty text when the username is fine, otherwise what is wrong. the server checks the same rule. */
const usernameError = v =>
  !v
    ? 'Enter a username'
    : /^[A-Za-z0-9._-]{2,30}$/.test(v)
    ? ''
    : 'Use 2 to 30 letters, numbers, dots, dashes or underscores'
const emailError = v =>
  !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
    ? ''
    : 'Enter a valid email address, or leave it empty'

function tempPassword () {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const b = new Uint32Array(10)
  crypto.getRandomValues(b)
  return [...b].map(n => a[n % a.length]).join('') + (2 + (b[0] % 8))
}

export default async function mount (el) {
  let data = null
  let error = null
  let started = S.pricesConfigured
  let color = S.brand.primary
  let draft = null // a custom color that is still being picked and has not been finished yet
  let availableAt = Date.now() + (S.brand.cooldownSeconds || 0) * 1000
  let lastJson = ''
  let dead = false

  const load = async (quiet = false) => {
    try {
      const d = await get('settings.get')
      if (dead) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      data = d
      S.catalog = d.catalog
      S.pricesConfigured = d.pricesConfigured
      S.brand = d.brand
      availableAt = Date.now() + d.brand.cooldownSeconds * 1000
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

  const minutesLeft = () =>
    Math.max(0, Math.ceil((availableAt - Date.now()) / 60000))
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
   * the preview and the buttons under the color choices. it is drawn on its own, so the browser's
   * color picker (which sits outside it) is never rebuilt while someone drags in it.
   */
  function colorLive () {
    const shown = draft ?? color
    const low = contrastWithWhite(shown) < 4.5
    const wait = minutesLeft()
    const unchanged = color.toUpperCase() === data.brand.primary.toUpperCase()
    return html`<div class="preview" style="--accent:${shown}">
        <span class="btn btn-primary btn-sm">Primary button</span
        ><span class="pill pill-soft">Highlight</span
        ><span class="strong accent-text">${shown.toUpperCase()}</span>
      </div>
      ${low
        ? html`<div class="alert alert-error">
            ${icon('error', 18)}
            <div>
              This color is too light for white text. Pick a darker one.
            </div>
          </div>`
        : ''}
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

  function paint () {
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
    const cat = data.catalog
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
    el.innerHTML = html` <div class="page-head">
        ${pageTitle(
          'Settings',
          'Manage prices, staff access, and how the app looks.'
        )}
        <a class="btn btn-outline" href="#/audit"
          >${icon('shield', 18)} <span>Audit log</span></a
        >
      </div>
      <div class="grid cols-2 settings-grid">
        <div class="stack">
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
          <section class="card card-pad">
            <h2 class="card-title">Appearance</h2>
            <p class="muted small" style="margin:4px 0 14px">
              Pick your shop's color. It is used for buttons, highlights, and
              the menu.
            </p>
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
            <div id="colorLive">${colorLive()}</div>
          </section>
        </div>
        <div class="stack">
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

  function staffDialog (u) {
    const adding = !u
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
    let role = u && u.role === 'owner' ? 'owner' : 'staff'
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
    $('#staffForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#staffError', d.el)
      box.hidden = true
      const username = $('#sUser', d.el).value.trim()
      const email = $('#sEmail', d.el).value.trim()
      let bad = false
      if (usernameError(username)) {
        setFieldError(d.el, 'sUser', usernameError(username))
        bad = true
      }
      if (emailError(email)) {
        setFieldError(d.el, 'sEmail', emailError(email))
        bad = true
      }
      if (adding && $('#sPass', d.el).value.length < 8) {
        setFieldError(d.el, 'sPass', 'Use at least 8 characters')
        bad = true
      }
      if (bad) return
      d.setBusy(true, 'Saving...')
      try {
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
        const tempShown = adding ? $('#sPass', d.el).value : ''
        d.close(true)
        data.staff = res.staff
        paint()
        toast(adding ? 'Staff account created' : 'Staff details saved')
        if (adding) showTemp(username.toLowerCase(), tempShown)
      } catch (e) {
        d.setBusy(false)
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
    $('#copyTemp', d.el).addEventListener('click', async () =>
      toast((await copyText(pass)) ? 'Password copied' : 'Could not copy', {
        kind: 'info'
      })
    )
  }

  async function staffMenu (btn) {
    const u = data.staff.find(x => x.id === +btn.dataset.id)
    if (!u) return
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

  /** shows the lists the server sent back after a change, and keeps the order form's copy up to date. */
  function applyCatalog (r) {
    data.catalog = r.catalog
    data.pricesConfigured = true
    S.catalog = r.catalog
    S.pricesConfigured = true
    paint()
  }

  /** add (item is null) or edit a service or a detergent. */
  function catalogDialog (kind, item) {
    const isService = kind === 'service'
    const adding = !item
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
    $('#cPrice', d.el).addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6)
    })
    $('#catForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const box = $('#catError', d.el)
      box.hidden = true
      const name = $('#cName', d.el).value.trim()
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
        const body = { id: item?.id, name, price: parseInt(priceText, 10) }
        if (isService) body.usesDetergent = $('#cUses', d.el).checked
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
    $('#cName', d.el).focus()
  }

  async function catalogMenu (kind, btn) {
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
          disabled: kind === 'service' && list.length <= 1
        }
      ],
      { align: 'right' }
    )
    if (v === 'edit') catalogDialog(kind, item)
    if (v === 'delete') deleteItem(kind, item)
  }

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
      applyCatalog(await post(`settings.${kind}_delete`, { id: item.id }))
      toast(`${item.name} deleted`)
    } catch (e) {
      toast(e.message, { kind: 'error' })
    }
  }

  /* --------------------------------------------------------------- shop name */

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
        await post('settings.shop_rename', { name })
        d.close(true)
        toast('Shop name changed')
        setTimeout(() => location.reload(), 800) // the menu and header show the new name after a reload
      } catch (e) {
        d.setBusy(false)
        $('.alert-text', box).textContent = e.message
        box.hidden = false
      }
    })
    $('#shopNameInput', d.el).select()
  }

  /* ----------------------------------------------------------- owner account */

  function accountDialog () {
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
      const v = id => $('#' + id, d.el).value
      const username = v('aUser').trim(),
        email = v('aEmail').trim(),
        nw = v('aNew'),
        cf = v('aConfirm'),
        cur = v('aCurrent')
      let bad = false
      if (usernameError(username)) {
        setFieldError(d.el, 'aUser', usernameError(username))
        bad = true
      }
      if (emailError(email)) {
        setFieldError(d.el, 'aEmail', emailError(email))
        bad = true
      }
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
      if (!cur) {
        setFieldError(d.el, 'aCurrent', 'Enter your current password to save')
        bad = true
      }
      if (bad) return
      d.setBusy(true, 'Saving...')
      try {
        await post('settings.account_update', {
          username,
          email,
          newPassword: nw,
          currentPassword: cur
        })
        d.close(true)
        toast('Account updated')
        setTimeout(() => location.reload(), 800) // the menu and sidebar show the new username after a reload
      } catch (e) {
        d.setBusy(false)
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
    $('#aUser', d.el).focus()
  }

  /* ---------------------------------------------------------------- events */

  const off = onAct(el, {
    start: () => {
      started = true
      paint()
    },
    retry: () => {
      error = null
      load()
    },
    addStaff: () => staffDialog(null),
    staffMenu,
    addService: () => catalogDialog('service', null),
    addDetergent: () => catalogDialog('detergent', null),
    serviceMenu: b => catalogMenu('service', b),
    detergentMenu: b => catalogMenu('detergent', b),
    editAccount: accountDialog,
    editShop: shopDialog,
    password: () => window.dispatchEvent(new Event('change-password')),
    swatch: b => {
      color = b.dataset.color
      draft = null
      paint()
    },
    finishColor: () => {
      if (!draft) return
      color = draft
      draft = null
      paint()
    },
    cancelColor: () => {
      draft = null
      paint()
    },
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
    // dragging in the picker only previews. the page is not redrawn, so the picker stays open until finish.
    if (e.target.id === 'customColor') {
      draft = e.target.value.toUpperCase()
      $('#colorLive', el).innerHTML = colorLive().toString()
    }
  })

  paint()
  await load()
  const stop = poll(() => load(true), 15000)
  const tick = setInterval(() => {
    if (data && draft === null && availableAt > Date.now() - 60000) paint()
  }, 30000)
  return () => {
    dead = true
    stop()
    off()
    clearInterval(tick)
  }
}
