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

/** the digits of a philippine mobile number, 11 at most. a pasted +63 or 63 start becomes 0. */
const phDigits = v => {
  let d = phoneKey(v)
  if (d.length === 12 && d.startsWith('639')) d = '0' + d.slice(2)
  return d.slice(0, 11)
}
/** "09171234567" becomes "0917-123-4567". partial numbers are shown as far as they go. */
const fmtPhone = v => {
  const d = phDigits(v)
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join('-')
}
/** empty text when the number is a complete 09xx-xxx-yyyy mobile number, otherwise what is wrong. */
const phoneError = v => {
  const d = phDigits(v)
  if (!d) return 'Enter the phone number'
  if (!d.startsWith('09'.slice(0, d.length)))
    return 'Mobile numbers start with 09'
  return d.length < 11 ? 'Enter all 11 digits, like 0917-123-4567' : ''
}

export default async function mount (el, params) {
  const editId = params[0] ? Number(params[0]) : null
  let editing = null

  if (editId) {
    el.innerHTML = skeletonCard().toString()
    try {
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
    if (!el.isConnected) return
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

  // the service and detergent lists come from settings. when editing, an item that was deleted after the
  // order was made is still offered, so the order can be saved without changing it.
  const services = S.catalog.services.map(s => ({ ...s }))
  if (editing && !services.some(s => s.code === editing.service)) {
    services.unshift({
      code: editing.service,
      name: editing.serviceName,
      price: editing.serviceCharge,
      usesDetergent: editing.detergent !== 'none'
    })
  }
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
  const sched = editing?.scheduledAt ? new Date(editing.scheduledAt) : null
  const svc = () => services.find(s => s.code === st.service)
  const usesDetergent = () => svc()?.usesDetergent !== false
  const detergent = () => (usesDetergent() ? st.detergent : 'none')
  const detInfo = () => detergents.find(d => d.code === detergent())
  const priceOf = () => (svc()?.price ?? 0) + (detInfo()?.price ?? 0)
  const detergentChoices = () => ({
    own: 'Own detergent',
    ...Object.fromEntries(
      detergents.map(d => [d.code, `${d.name} · ${peso(d.price)}`])
    )
  })
  // editing keeps the old price unless the service or detergent changed.
  const total = () =>
    editing &&
    editing.service === st.service &&
    editing.detergent === detergent()
      ? editing.total
      : priceOf()
  const num = id => {
    const v = $('#' + id, el).value
    return v === '' ? 0 : parseInt(v, 10) || 0
  }
  const title = editing
    ? editing.number == null
      ? 'Edit order'
      : `Edit order #${editing.number}`
    : 'New order'
  const crumb = editing
    ? `Orders / ${editing.customerName} · Edit order`
    : 'Orders / Add an order'
  const backTo = editing ? `#/orders/${editing.id}` : '#/orders'

  el.innerHTML = html` <div class="page-head">
      <div>
        <h1 class="title">${title}</h1>
        <p class="sub">${crumb}</p>
      </div>
      <a class="btn btn-outline" href="${backTo}">Cancel</a>
    </div>
    <form id="orderForm" novalidate>
      <div class="grid cols-2 form-grid">
        <div class="stack">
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
          <section class="card card-pad">
            <h2 class="card-title">Laundry and payment</h2>
            <div style="margin-top:16px">
              <div class="muted" style="margin-bottom:8px">Service</div>
              <div class="seg seg-wrap" id="serviceSeg">
                ${services.map(
                  s =>
                    html`<button type="button" data-service="${s.code}">
                      ${s.name}
                    </button>`
                )}
              </div>
              <div class="field" style="margin:14px 0 0">
                <label for="f-det">Detergent</label>
                <button type="button" class="input pick" id="f-det">
                  <span></span>${icon('down', 18)}
                </button>
                <div class="field-help" id="detergentNote"></div>
              </div>
              <hr class="divider" />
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
          <p class="muted small" id="priceHelper"></p>
        </div>
        <div class="stack">
          <section class="card card-pad">
            <h2 class="card-title">Delivery or pickup</h2>
            <div style="margin-top:16px">
              <div class="seg" id="fulfillSeg">
                <button type="button" data-fulfill="delivery">Delivery</button
                ><button type="button" data-fulfill="pickup">Pickup</button>
              </div>
              <div class="field" id="addressField" style="margin-top:16px">
                <label for="f-address">Delivery address</label
                ><textarea class="input" id="f-address" rows="2">
${editing?.address ?? ''}</textarea
                >
                <div class="field-error" data-for="f-address"></div>
              </div>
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
          <section class="card card-pad">
            <h2 class="card-title">Payment summary</h2>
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
      <div class="savebar">
        <button
          type="submit"
          class="btn btn-primary btn-block"
          id="saveBtnBar"
        ></button>
      </div>
    </form>`.toString()

  $('#f-amount', el).value = editing ? String(editing.amountPaid) : ''

  /** brings every changing part of the form in line with the current choices. */
  function sync () {
    $$('#serviceSeg button', el).forEach(b =>
      b.classList.toggle('on', b.dataset.service === st.service)
    )
    $$('#fulfillSeg button', el).forEach(b =>
      b.classList.toggle('on', b.dataset.fulfill === st.fulfillment)
    )
    const uses = usesDetergent()
    const pick = $('#f-det', el)
    pick.disabled = !uses
    $('span', pick).textContent = uses
      ? detergentChoices()[st.detergent] ?? 'Own detergent'
      : 'Not needed'
    const extra = detInfo()?.price ?? 0
    $('#detergentNote', el).textContent = !uses
      ? 'This service does not use detergent.'
      : extra > 0
      ? `Adds ${peso(extra)} to the service price.`
      : 'No extra charge.'
    $('#addressField', el).hidden = st.fulfillment !== 'delivery'
    const t = total()
    if (!st.amountTouched) $('#f-amount', el).value = String(t)
    const paid = num('f-amount')
    $('#sumTotalLabel', el).textContent =
      st.fulfillment === 'delivery'
        ? 'Total · local delivery included'
        : 'Total'
    $('#sumTotal', el).textContent = peso(t)
    const sp = $('#sumPaid', el)
    if (sp) sp.textContent = peso(paid)
    $('#sumBalance', el).textContent = peso(Math.max(0, t - paid))
    $('#priceHelper', el).textContent = `${svc().name} ${peso(svc().price)}${
      extra > 0 ? ` + ${detInfo().name} ${peso(extra)}` : ''
    } = ${peso(priceOf())}.`
    $('#saveBtnBar', el).textContent = `${
      editing ? 'Save changes' : 'Save order'
    } · ${peso(t)}`
  }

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
      runPick(dp, detergentChoices(), st.detergent, v => {
        st.detergent = v
        sync()
      })
  })
  $('#f-amount', el).addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8)
    st.amountTouched = true
    sync()
  })

  // a returning customer's name and address are filled in from their phone number.
  const autofill = debounce(async () => {
    const key = phoneKey($('#f-phone', el)?.value ?? '')
    if (key.length < 11) return
    try {
      const c = (await get('customers.find', { key })).customer
      if (!c || !el.isConnected) return
      if (!$('#f-name', el).value.trim()) $('#f-name', el).value = c.name
      if (!$('#f-address', el).value.trim())
        $('#f-address', el).value = c.address
    } catch {
      /* optional help; ignore */
    }
  }, 300)
  // the phone number is kept in the 09xx-xxx-yyyy format while typing, and the cursor stays where it was.
  const phoneEl = $('#f-phone', el)
  phoneEl.addEventListener('input', () => {
    const digitsBefore = phoneKey(
      phoneEl.value.slice(0, phoneEl.selectionStart ?? phoneEl.value.length)
    ).length
    phoneEl.value = fmtPhone(phoneEl.value)
    let pos = 0
    for (let seen = 0; pos < phoneEl.value.length && seen < digitsBefore; pos++)
      if (/\d/.test(phoneEl.value[pos])) seen++
    try {
      phoneEl.setSelectionRange(pos, pos)
    } catch {
      /* not supported */
    }
    const msg = phoneError(phoneEl.value)
    setFieldError(el, 'f-phone', msg.startsWith('Mobile') ? msg : '')
  })
  phoneEl.addEventListener('blur', () => {
    if (phoneEl.value) setFieldError(el, 'f-phone', phoneError(phoneEl.value))
  })
  if (!editing) phoneEl.addEventListener('input', autofill)

  $('#orderForm', el).addEventListener('submit', async ev => {
    ev.preventDefault()
    clearFieldErrors(el)
    const name = $('#f-name', el).value.trim()
    const phone = $('#f-phone', el).value.trim()
    const address = $('#f-address', el).value.trim()
    const amountText = $('#f-amount', el).value
    let bad = false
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
    if (bad) {
      $('.is-invalid', el)?.focus()
      return
    }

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
    const buttons = $$('#saveBtn, #saveBtnBar', el)
    buttons.forEach(b => {
      b.disabled = true
    })
    try {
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
      buttons.forEach(b => {
        b.disabled = false
      })
      toast(e.message, { kind: 'error' })
    }
  })

  sync()
  $('#f-name', el).focus()
}
