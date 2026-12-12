/**
 * new order and edit order form (hash routes #/orders/new and #/orders/:id/edit).
 *
 * what this page does:
 * - one form for both jobs. with no id in the url it creates an order, with an id it loads that order and edits it
 * - sections: customer (name and phone), laundry and payment (service, detergent, amount paid), delivery or pickup (address, date, time) and a live payment summary
 * - the price, the balance and the labels are recalculated in the browser by sync() every time a choice changes
 *
 * functionality rules:
 * - services and detergents come from the shop settings (S.catalog). a service or detergent that was deleted after the order was made is still offered when editing that order, so saving does not change it by accident
 * - some services do not use detergent, then the detergent menu is disabled and the order is saved with detergent none
 * - price = service price + detergent extra price. when editing, the saved total is kept unless the service or the detergent was changed
 * - on a new order the amount paid follows the total until the user types an amount, an edited order starts with its saved amount
 * - the amount paid may be 0 (pay later) but it cannot be empty
 * - phone numbers are Philippine mobile numbers, 11 digits starting with 09, shown as 09XX-XXX-YYYY. a +63 or 63 start is changed to 0
 * - on a new order, typing a full phone number fills the name and the address of a returning customer, but only into empty boxes
 * - delivery needs an address, pickup hides the address box and saves it empty. a time needs a date
 * - new orders can be scheduled from today up to 30 days ahead, an edited order keeps whatever date it had
 * - cancelled orders cannot be edited
 * - the page tells the user that changes are logged in the order history, the php side has to really do that, ako na bahala dyan
 *
 * backend calls used: orders.get (edit mode), customers.find (autofill), orders.create, orders.update
 */
import { get, post } from '../api.js'
import { S, go } from '../state.js'
import {
  html,
  $,
  $$,
  peso,
  phoneKey,
  todayYmd,
  addDaysYmd,
  ymd,
  hhmm,
  toast,
  stateCard,
  skeletonCard,
  setFieldError,
  clearFieldErrors,
  debounce,
  icon,
  runPick
} from '../ui.js'

/**
 * returns only the digits of a Philippine mobile number, 11 at most.
 * examples: 0917-123-4567 gives 09171234567 and +63 917 123 4567 gives 09171234567.
 * a number pasted with the country code (63 followed by 9, 12 digits in total) is changed to the local form that starts with 0.
 */
const phDigits = v => {
  //this phoneKey keeps only the digits of whatever was typed or pasted
  let d = phoneKey(v)
  //this a pasted +63 number has 12 digits and starts with 639, the 63 is swapped for a 0
  if (d.length === 12 && d.startsWith('639')) d = '0' + d.slice(2)
  //this never more than 11 digits
  return d.slice(0, 11)
}
/**
 * formats the digits as 0917-123-4567.
 * a half typed number is shown as far as it goes, for example 0917-12, and it never ends with a dash.
 */
const fmtPhone = v => {
  const d = phDigits(v)
  //this cuts the digits in groups of 4, 3 and 4 and joins them with dashes, filter(Boolean) drops the empty groups so there is no dash at the end while typing
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join('-')
}
/**
 * gives back an empty text when the number is a complete mobile number, otherwise the message to show.
 * messages: Enter the phone number (empty), Mobile numbers start with 09 (wrong start), Enter all 11 digits (not complete yet).
 */
const phoneError = v => {
  const d = phDigits(v)
  //this rule 1, the box is empty
  if (!d) return 'Enter the phone number'
  //this rule 2, the digits typed so far must be the beginning of 09, so 0 and 09 are fine while typing but a 1 is wrong at once
  if (!d.startsWith('09'.slice(0, d.length)))
    return 'Mobile numbers start with 09'
  //this rule 3, fewer than 11 digits is not complete yet, exactly 11 digits gives an empty text which means valid
  return d.length < 11 ? 'Enter all 11 digits, like 0917-123-4567' : ''
}

/**
 * mount is called by the app's page loader for both routes of the form.
 * params[0] is the order id only in edit mode (#/orders/12/edit), for a new order there is no id.
 * it returns nothing, the form needs no timers, so there is no cleanup function.
 */
export default async function mount (el, params) {
  //this when the url has an id the form is in edit mode, without an id it is a new order
  const editId = params[0] ? Number(params[0]) : null
  //this editing is the existing order that is being edited, null for a new order
  let editing = null

  //this edit mode only, the order is loaded first with a skeleton on screen, and the form is replaced by a message when the order cannot be opened or is cancelled
  if (editId) {
    el.innerHTML = skeletonCard().toString()
    try {
      //this loads the order, ako na bahala sa php ng orders.get
      editing = (await get('orders.get', { id: editId })).order
    } catch (e) {
      el.innerHTML = html`<div class="card">
        ${stateCard({
          icon: 'error',
          error: true,
          title: "We couldn't open this order",
          text: e.message
        })}
      </div>`.toString()
      return
    }
    //this the user left the page while the order was loading
    if (!el.isConnected) return
    //this a cancelled order cannot be edited, the user sees this message and a link back to the order
    if (editing.cancelled) {
      el.innerHTML = html`<div class="card">
        ${stateCard({
          icon: 'error',
          error: true,
          title: 'This order was cancelled',
          text: 'Cancelled orders cannot be edited.'
        })}
        <div class="center" style="padding-bottom:24px">
          <a class="btn btn-outline" href="#/orders/${editing.id}"
            >Back to order</a
          >
        </div>
      </div>`.toString()
      return
    }
  }

  //this the service and detergent lists come from the shop settings (S.catalog), they are copied so the changes below never touch the shared catalog
  //this when editing, an item that was deleted after the order was made is still offered, so the order can be saved without changing it
  const services = S.catalog.services.map(s => ({ ...s }))
  //this the saved service no longer exists in settings, so it is added back at the top with the saved name and price
  if (editing && !services.some(s => s.code === editing.service)) {
    services.unshift({
      code: editing.service,
      name: editing.serviceName,
      price: editing.serviceCharge,
      usesDetergent: editing.detergent !== 'none'
    })
  }
  //this same idea for detergents, own and none are built in so they are never in this list
  const detergents = S.catalog.detergents.map(d => ({ ...d }))
  if (
    editing &&
    !['own', 'none'].includes(editing.detergent) &&
    !detergents.some(d => d.code === editing.detergent)
  ) {
    detergents.unshift({
      code: editing.detergent,
      name: editing.detergentName,
      price: editing.detergentCharge
    })
  }
  //this st is the part of the form state that is not kept in an input
  //this service starts as the saved one, or the service coded both when it exists, otherwise the first service
  //this detergent starts as the saved one (unless it was none), otherwise the first detergent of the shop, or own when the shop has none
  //this fulfillment starts as delivery for a new order
  //this amountTouched is true when editing so the saved amount is never overwritten, on a new order it stays false until the user types an amount
  const st = {
    service:
      editing?.service ??
      (services.find(s => s.code === 'both') ?? services[0])?.code,
    detergent:
      editing && editing.detergent !== 'none'
        ? editing.detergent
        : detergents[0]?.code ?? 'own',
    fulfillment: editing?.fulfillment ?? 'delivery',
    amountTouched: !!editing
  }
  const today = todayYmd()
  //this is the saved schedule as a Date, null when there is none, it fills the date and time boxes
  const sched = editing?.scheduledAt ? new Date(editing.scheduledAt) : null
  //this small helpers read the current choices, svc is the chosen service
  //this usesDetergent is false only when the service says it does not use detergent
  //this detergent() is the real detergent code, none when the service does not use detergent
  //this detInfo is the catalog row of that detergent, own and none have no row so their extra price is 0
  //this priceOf is the service price plus the detergent extra price
  const svc = () => services.find(s => s.code === st.service)
  const usesDetergent = () => svc()?.usesDetergent !== false
  const detergent = () => (usesDetergent() ? st.detergent : 'none')
  const detInfo = () => detergents.find(d => d.code === detergent())
  const priceOf = () => (svc()?.price ?? 0) + (detInfo()?.price ?? 0)
  //this is the list of the detergent menu, Own detergent first and then every shop detergent with its extra price
  const detergentChoices = () => ({
    own: 'Own detergent',
    ...Object.fromEntries(
      detergents.map(d => [d.code, `${d.name} · ${peso(d.price)}`])
    )
  })
  //this the total rule, an edited order keeps its saved total as long as the service and the detergent are the same, so a later price change in settings does not change old orders, the list price is used only for a new order or when something was changed
  const total = () =>
    editing &&
    editing.service === st.service &&
    editing.detergent === detergent()
      ? editing.total
      : priceOf()
  //this reads a number input by its id, an empty or invalid text counts as 0
  const num = id => {
    const v = $('#' + id, el).value
    return v === '' ? 0 : parseInt(v, 10) || 0
  }
  //this the texts of the page header: the title, the line under it, and where the Cancel button goes back to (the order when editing, the list when new)
  const title = editing
    ? editing.number == null
      ? 'Edit order'
      : `Edit order #${editing.number}`
    : 'New order'
  const crumb = editing
    ? `Orders / ${editing.customerName} · Edit order`
    : 'Orders / Add an order'
  const backTo = editing ? `#/orders/${editing.id}` : '#/orders'

  //this renders the form once, after this only small parts are changed by sync(), so the values typed by the user are never wiped
  el.innerHTML = html` <div class="page-head">
      <div>
        <h1 class="title">${title}</h1>
        <p class="sub">${crumb}</p>
      </div>
      <a class="btn btn-outline" href="${backTo}">Cancel</a>
    </div>
    <!--this the form, novalidate because every check runs in the submit handler with friendly messages under each field-->
    <form id="orderForm" novalidate>
      <!--this two columns, the left one has customer, laundry and payment, the right one has delivery or pickup and the summary-->
      <div class="grid cols-2 form-grid">
        <div class="stack">
          <!--this customer card, the name and a phone number that formats itself while typing-->
          <section class="card card-pad">
            <h2 class="card-title">Customer</h2>
            <div class="two-col" style="margin-top:16px">
              <div class="field">
                <label for="f-name">Full name</label
                ><input
                  class="input"
                  id="f-name"
                  autocomplete="off"
                  value="${editing?.customerName ?? ''}"
                />
                <div class="field-error" data-for="f-name"></div>
              </div>
              <div class="field">
                <label for="f-phone">Phone number</label
                ><input
                  class="input"
                  id="f-phone"
                  type="tel"
                  inputmode="numeric"
                  autocomplete="off"
                  placeholder="09XX-XXX-YYYY"
                  value="${fmtPhone(editing?.customerPhone ?? '')}"
                />
                <div class="field-error" data-for="f-phone"></div>
              </div>
            </div>
          </section>
          <!--this laundry and payment card, the service buttons, the detergent menu and the amount paid-->
          <section class="card card-pad">
            <h2 class="card-title">Laundry and payment</h2>
            <div style="margin-top:16px">
              <div class="muted" style="margin-bottom:8px">Service</div>
              <!--this one button per service of the shop, the active one gets the on style from sync()-->
              <div class="seg seg-wrap" id="serviceSeg">
                ${services.map(
                  s =>
                    html`<button type="button" data-service="${s.code}">
                      ${s.name}
                    </button>`
                )}
              </div>
              <!--this detergent menu, it is disabled and says Not needed for services that do not use detergent-->
              <div class="field" style="margin:14px 0 0">
                <label for="f-det">Detergent</label>
                <button type="button" class="input pick" id="f-det">
                  <span></span>${icon('down', 18)}
                </button>
                <div class="field-help" id="detergentNote"></div>
              </div>
              <hr class="divider" />
              <!--this amount paid, on a new order it starts equal to the total and stops following the price once the user types in it-->
              <div class="field" style="margin-bottom:0">
                <label for="f-amount">Amount paid (₱)</label>
                <div class="prefix-wrap">
                  <span class="prefix">₱</span
                  ><input
                    class="input num"
                    id="f-amount"
                    inputmode="numeric"
                    autocomplete="off"
                  />
                </div>
                <div class="field-error" data-for="f-amount"></div>
              </div>
            </div>
          </section>
          <!--this one line that explains how the price is made, it is filled by sync()-->
          <p class="muted small" id="priceHelper"></p>
        </div>
        <div class="stack">
          <!--this delivery or pickup card, with the address, the date and the time-->
          <section class="card card-pad">
            <h2 class="card-title">Delivery or pickup</h2>
            <div style="margin-top:16px">
              <!--this delivery or pickup choice-->
              <div class="seg" id="fulfillSeg">
                <button type="button" data-fulfill="delivery">Delivery</button
                ><button type="button" data-fulfill="pickup">Pickup</button>
              </div>
              <!--this address box, hidden for pickup and required for delivery-->
              <div class="field" id="addressField" style="margin-top:16px">
                <label for="f-address">Delivery address</label
                ><textarea class="input" id="f-address" rows="2">
${editing?.address ?? ''}</textarea
                >
                <div class="field-error" data-for="f-address"></div>
              </div>
              <!--this schedule, a date and an optional time, new orders can only be scheduled from today up to 30 days ahead, an edited order keeps its own date-->
              <div class="two-col" style="margin-top:16px">
                <div class="field">
                  <label for="f-date">Date</label
                  ><input
                    class="input"
                    id="f-date"
                    type="date"
                    value="${sched ? ymd(sched) : today}"
                    ${editing
                      ? ''
                      : html`min="${today}" max="${addDaysYmd(today, 30)}"`}
                  />
                  <div class="field-error" data-for="f-date"></div>
                </div>
                <div class="field">
                  <label for="f-time">Time</label
                  ><input
                    class="input"
                    id="f-time"
                    type="time"
                    value="${sched ? hhmm(sched) : ''}"
                  />
                </div>
              </div>
            </div>
          </section>
          <!--this payment summary card, the total, the balance and the Save button for wide screens-->
          <section class="card card-pad">
            <h2 class="card-title">Payment summary</h2>
            <!--this the summary lines, total, amount paid (only when editing) and the balance after payment, all filled by sync()-->
            <div style="margin-top:14px">
              <div class="kv">
                <span class="muted" id="sumTotalLabel">Total</span
                ><span class="strong accent-text" id="sumTotal"></span>
              </div>
              ${editing
                ? html`<div class="kv">
                    <span class="muted">Amount paid</span
                    ><span class="strong" id="sumPaid"></span>
                  </div>`
                : ''}
              <div class="kv">
                <span class="muted">Balance after payment</span
                ><span class="strong" id="sumBalance"></span>
              </div>
              <hr class="divider" style="margin:12px 0" />
              <div class="row between wrap-gap">
                <span class="muted small"
                  >${editing
                    ? 'Changes are logged in the order history.'
                    : 'New orders start as Received.'}</span
                >
                <button
                  type="submit"
                  class="btn btn-primary only-wide-btn"
                  id="saveBtn"
                >
                  ${editing ? 'Save changes' : 'Save order'}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
      <!--this bottom save bar for small screens, its text is filled by sync() and includes the total-->
      <div class="savebar">
        <button
          type="submit"
          class="btn btn-primary btn-block"
          id="saveBtnBar"
        ></button>
      </div>
    </form>`.toString()

  //this the amount box is filled by code and not in the template, a new order starts empty until sync() puts the total in it
  $('#f-amount', el).value = editing ? String(editing.amountPaid) : ''

  /**
   * brings every changing part of the form in line with the current choices. it is called after every click and after every change of the amount.
   * it marks the active service and delivery option, enables or disables the detergent menu, shows or hides the address box,
   * follows the total in the amount box (new orders only), and rewrites the summary, the price sentence and the text of the bottom save button.
   */
  function sync () {
    //this marks the active service and the active delivery option with the on style
    $$('#serviceSeg button', el).forEach(b =>
      b.classList.toggle('on', b.dataset.service === st.service)
    )
    $$('#fulfillSeg button', el).forEach(b =>
      b.classList.toggle('on', b.dataset.fulfill === st.fulfillment)
    )
    //this services like dry only do not use detergent, so the detergent button is disabled and says Not needed
    const uses = usesDetergent()
    const pick = $('#f-det', el)
    pick.disabled = !uses
    $('span', pick).textContent = uses
      ? detergentChoices()[st.detergent] ?? 'Own detergent'
      : 'Not needed'
    //this extra is the detergent price added to the service, it also decides the help text under the detergent menu
    const extra = detInfo()?.price ?? 0
    $('#detergentNote', el).textContent = !uses
      ? 'This service does not use detergent.'
      : extra > 0
      ? `Adds ${peso(extra)} to the service price.`
      : 'No extra charge.'
    //this the address box exists only for delivery
    $('#addressField', el).hidden = st.fulfillment !== 'delivery'
    //this t is the current total of the order
    const t = total()
    //this on a new order the amount paid follows the total until the user types an amount
    if (!st.amountTouched) $('#f-amount', el).value = String(t)
    const paid = num('f-amount')
    //this the label says local delivery included for delivery orders, there is no separate delivery fee
    $('#sumTotalLabel', el).textContent =
      st.fulfillment === 'delivery'
        ? 'Total · local delivery included'
        : 'Total'
    $('#sumTotal', el).textContent = peso(t)
    const sp = $('#sumPaid', el)
    if (sp) sp.textContent = peso(paid)
    //this balance after payment never goes below 0, an overpayment just shows 0
    $('#sumBalance', el).textContent = peso(Math.max(0, t - paid))
    //this explains the price in one sentence, service price plus detergent price equals the list price, for an edited order it can differ from the saved total because the saved total is kept as explained at total()
    $('#priceHelper', el).textContent = `${svc().name} ${peso(svc().price)}${
      extra > 0 ? ` + ${detInfo().name} ${peso(extra)}` : ''
    } = ${peso(priceOf())}.`
    //this the text of the bottom save button for small screens, it includes the total
    $('#saveBtnBar', el).textContent = `${
      editing ? 'Save changes' : 'Save order'
    } · ${peso(t)}`
  }

  //this one click listener for the whole form, closest() finds out which service button, delivery button or detergent menu was clicked
  el.addEventListener('click', e => {
    const s = e.target.closest('[data-service]')
    if (s) {
      st.service = s.dataset.service
      sync()
    }
    const f = e.target.closest('[data-fulfill]')
    if (f) {
      st.fulfillment = f.dataset.fulfill
      sync()
    }
    const dp = e.target.closest('#f-det')
    if (dp && !dp.disabled)
      //this opens the detergent menu, the chosen value is saved in st and sync() refreshes everything
      runPick(dp, detergentChoices(), st.detergent, v => {
        st.detergent = v
        sync()
      })
  })
  //this amount paid takes digits only, 8 at most, and once the user types here it no longer follows the price
  $('#f-amount', el).addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8)
    st.amountTouched = true
    sync()
  })

  //this a returning customer's name and address are filled in from the phone number, but only into boxes that are still empty so typed text is never overwritten
  //this debounce waits 300 ms after the last key, so the server is not called on every digit
  const autofill = debounce(async () => {
    const key = phoneKey($('#f-phone', el)?.value ?? '')
    //this only complete numbers of 11 digits are looked up
    if (key.length < 11) return
    try {
      //this calls customers.find, ako na bahala sa php nito, null dapat ang ibalik kapag walang nakitang customer
      const c = (await get('customers.find', { key })).customer
      if (!c || !el.isConnected) return
      if (!$('#f-name', el).value.trim()) $('#f-name', el).value = c.name
      if (!$('#f-address', el).value.trim())
        $('#f-address', el).value = c.address
    } catch {
      //this the autofill is only a help, if the lookup fails the user just types the details by hand, so the error is ignored on purpose
    }
  }, 300)
  //this the phone number is kept in the 09XX-XXX-YYYY format while the user types and the cursor stays where it was
  //this the trick below counts the digits left of the cursor before the text is reformatted, then walks the new text until the same count of digits is passed
  const phoneEl = $('#f-phone', el)
  phoneEl.addEventListener('input', () => {
    const digitsBefore = phoneKey(
      phoneEl.value.slice(0, phoneEl.selectionStart ?? phoneEl.value.length)
    ).length
    phoneEl.value = fmtPhone(phoneEl.value)
    //this finds the new cursor place, the position right after the same number of digits as before
    let pos = 0
    for (let seen = 0; pos < phoneEl.value.length && seen < digitsBefore; pos++)
      if (/\d/.test(phoneEl.value[pos])) seen++
    try {
      phoneEl.setSelectionRange(pos, pos)
    } catch {
      //this some input types do not allow setting the cursor, then it just stays where the browser puts it
    }
    //this while typing only the wrong start (not 09) is shown, the incomplete message waits for blur or submit so it does not nag the user
    const msg = phoneError(phoneEl.value)
    setFieldError(el, 'f-phone', msg.startsWith('Mobile') ? msg : '')
  })
  //this when the user leaves the box the full check runs, unless the box is empty
  phoneEl.addEventListener('blur', () => {
    if (phoneEl.value) setFieldError(el, 'f-phone', phoneError(phoneEl.value))
  })
  //this autofill is only for new orders, an edited order already has its customer
  if (!editing) phoneEl.addEventListener('input', autofill)

  //this submit handler, it checks everything, shows all the problems together, puts the focus on the first bad field and only then sends
  $('#orderForm', el).addEventListener('submit', async ev => {
    ev.preventDefault()
    clearFieldErrors(el)
    const name = $('#f-name', el).value.trim()
    const phone = $('#f-phone', el).value.trim()
    const address = $('#f-address', el).value.trim()
    const amountText = $('#f-amount', el).value
    //this bad becomes true when any rule fails, so all the messages are shown at once
    let bad = false
    //this the rules, the name is required, the phone must be a complete valid mobile number, delivery needs an address, the amount paid cannot be empty (0 is allowed) and a time needs a date
    if (!name) {
      setFieldError(el, 'f-name', 'Enter the customer name')
      bad = true
    }
    const phoneMsg = phoneError(phone)
    if (phoneMsg) {
      setFieldError(el, 'f-phone', phoneMsg)
      bad = true
    }
    if (st.fulfillment === 'delivery' && !address) {
      setFieldError(el, 'f-address', 'Enter the delivery address')
      bad = true
    }
    if (amountText === '') {
      setFieldError(el, 'f-amount', 'Enter the amount paid')
      bad = true
    }
    const date = $('#f-date', el).value
    const time = $('#f-time', el).value
    if (time && !date) {
      setFieldError(el, 'f-date', 'Choose a date')
      bad = true
    }
    //this stops here and puts the focus on the first field marked invalid
    if (bad) {
      $('.is-invalid', el)?.focus()
      return
    }

    //this the data sent to the server, the address is cleared for pickup, scheduledAt is the date plus the time or null, and detergent is none when the service does not use detergent
    //this the phone goes as typed with dashes, ako na bahala sa php na linisin ito at gawing customer key
    const body = {
      customerName: name,
      customerPhone: phone,
      service: st.service,
      detergent: detergent(),
      fulfillment: st.fulfillment,
      address: st.fulfillment === 'delivery' ? address : '',
      scheduledAt: time ? `${date} ${time}` : null,
      amountPaid: num('f-amount')
    }
    //this both save buttons (wide screens and the bottom bar) are locked together while saving
    const buttons = $$('#saveBtn, #saveBtnBar', el)
    buttons.forEach(b => {
      b.disabled = true
    })
    try {
      //this edit sends orders.update with the id and goes back to that order, a new order sends orders.create and goes back to the list
      if (editing) {
        await post('orders.update', { ...body, id: editing.id })
        toast('Changes saved')
        go(`/orders/${editing.id}`)
      } else {
        await post('orders.create', body)
        toast('Order saved')
        go('/orders')
      }
    } catch (e) {
      //this the save failed, the buttons are unlocked so the user can fix it and try again
      buttons.forEach(b => {
        b.disabled = false
      })
      toast(e.message, { kind: 'error' })
    }
  })

  //this first fill of every changing part of the form
  sync()
  //this puts the cursor in the name box so the user can start typing right away
  $('#f-name', el).focus()
}
