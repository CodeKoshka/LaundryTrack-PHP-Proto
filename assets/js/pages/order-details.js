import { get, post } from '../api.js'
import { go } from '../state.js'
import {
  html,
  $,
  icon,
  onAct,
  poll,
  preserveFocus,
  peso,
  fmtDate,
  fmtTime,
  fmtDMTime,
  pageTitle,
  stateCard,
  skeletonCard,
  toast,
  openMenu,
  openDialog,
  confirmDialog,
  setFieldError,
  clearFieldErrors,
  STATUS,
  daysSince,
  plural
} from '../ui.js'
import { statusButton, pickStatus } from './shared.js'

export default async function mount (el, params) {
  const id = Number(params[0])
  let o = null
  let error = null
  let lastJson = ''
  let dead = false

  const load = async (quiet = false) => {
    try {
      const d = (await get('orders.get', { id })).order
      if (dead) return
      const j = JSON.stringify(d)
      if (quiet && j === lastJson) return
      lastJson = j
      o = d
      error = null
      paint()
    } catch (e) {
      if (dead) return
      if (!quiet || !o) {
        error = e
        o = null
        paint()
      }
    }
  }

  const tel = n => 'tel:' + n.replace(/[^\d+]/g, '')

  function paint () {
    preserveFocus(el, () => {
      if (error) {
        el.innerHTML = html`<div class="page-head">
            ${pageTitle('Order details', 'Orders / Order details')}<a
              class="btn btn-outline"
              href="#/orders"
              >Back</a
            >
          </div>
          <div class="card">
            ${stateCard({
              icon: 'wifiOff',
              error: true,
              retry: error.status !== 404,
              title:
                error.status === 404
                  ? 'This order is not available'
                  : "We couldn't load this order",
              text: error.message
            })}
          </div>`.toString()
        return
      }
      if (!o) {
        el.innerHTML = skeletonCard().toString()
        return
      }
      const label = o.number == null ? 'New order' : `Order #${o.number}`
      const delivery = o.fulfillment === 'delivery'
      const readyDays =
        o.status === 'ready' && !o.cancelled
          ? daysSince(
              o.history.filter(h => h.status === 'ready').pop()?.at ??
                o.createdAt
            )
          : 0
      el.innerHTML = html` <div class="page-head">
          <div>${pageTitle(label, `Orders / ${o.customerName}`)}</div>
          <div class="row wrap-gap head-actions">
            <a class="btn btn-outline" href="#/orders"
              >${icon('back', 18)} Back</a
            >
            ${o.cancelled
              ? ''
              : html`<a class="btn btn-outline" href="#/orders/${o.id}/slip"
                    >${icon('file', 18)} Claim slip</a
                  >
                  <a class="btn btn-outline" href="#/orders/${o.id}/edit"
                    >Edit order</a
                  >
                  <button
                    class="icon-btn bordered"
                    data-act="more"
                    aria-label="More actions"
                  >
                    ${icon('dotsV')}
                  </button>`}
          </div>
        </div>
        ${o.cancelled
          ? html`<div class="alert alert-error">
              ${icon('error', 18)}
              <div>
                <strong>This order was cancelled</strong>
                <div>
                  It no longer appears in the order lists. The record is kept in
                  the audit log.
                </div>
              </div>
            </div>`
          : ''}
        <div class="grid cols-2 details-grid">
          <div class="stack">
            <section class="card card-pad">
              <div class="row between">
                <h2 class="card-title">Customer</h2>
                ${o.cancelled ? '' : statusButton(o)}
              </div>
              <div style="margin-top:12px">
                <div class="strong" style="font-size:17px">
                  ${o.customerName}
                </div>
                <div class="muted">${o.customerPhone}</div>
              </div>
              <div class="row wrap-gap" style="margin-top:14px">
                <a class="btn btn-outline btn-sm" href="${tel(o.customerPhone)}"
                  >${icon('phone', 16)} Call</a
                >
                <a
                  class="btn btn-outline btn-sm"
                  href="sms:${tel(o.customerPhone).slice(4)}"
                  >${icon('sms', 16)} Text</a
                >
              </div>
              ${readyDays >= 1
                ? html`<div class="alert alert-info" style="margin-bottom:0">
                    ${icon('clock', 18)}
                    <div>
                      Ready for ${plural(readyDays, 'day', 'days')}. Remind the
                      customer to claim their laundry.
                    </div>
                  </div>`
                : ''}
            </section>
            <section class="card card-pad">
              <h2 class="card-title">Laundry</h2>
              <div style="margin-top:8px">
                <div class="kv">
                  <span class="muted">Service</span
                  ><span class="strong"
                    >${o.serviceName} · ${peso(o.serviceCharge)}</span
                  >
                </div>
                <div class="kv">
                  <span class="muted">Detergent</span
                  ><span class="strong"
                    >${o.detergentName}${o.detergentCharge > 0
                      ? ` · ${peso(o.detergentCharge)}`
                      : ''}</span
                  >
                </div>
                <div class="kv">
                  <span class="muted">${delivery ? 'Delivery' : 'Pickup'}</span
                  ><span class="strong"
                    >${o.scheduledAt
                      ? `${fmtDate(o.scheduledAt)}, ${fmtTime(
                          o.scheduledAt
                        )} PHT`
                      : 'No time set'}</span
                  >
                </div>
                ${delivery && o.address
                  ? html`<div class="kv">
                      <span class="muted">Address</span
                      ><span class="strong">${o.address}</span>
                    </div>`
                  : ''}
              </div>
            </section>
          </div>
          <div class="stack">
            <section class="card card-pad">
              <h2 class="card-title">Payment</h2>
              <div style="margin-top:8px">
                <div class="kv">
                  <span class="muted">Total</span
                  ><span class="strong accent-text">${peso(o.total)}</span>
                </div>
                <div class="kv">
                  <span class="muted">Paid</span
                  ><span class="strong">${peso(o.amountPaid)}</span>
                </div>
                <div class="kv">
                  <span class="muted">Balance</span
                  ><span class="strong ${o.balance > 0 ? 'red' : ''}"
                    >${peso(o.balance)}</span
                  >
                </div>
                ${o.paidAt
                  ? html`<div class="kv">
                      <span class="muted">Last payment</span
                      ><span class="muted">${fmtDMTime(o.paidAt)}</span>
                    </div>`
                  : ''}
              </div>
              ${!o.cancelled && o.balance > 0
                ? html`<button
                    class="btn btn-primary btn-block"
                    style="margin-top:14px"
                    data-act="pay"
                  >
                    ${icon('cash', 18)} Record payment
                  </button>`
                : ''}
              ${!o.cancelled && o.balance === 0
                ? html`<div class="alert alert-info" style="margin-bottom:0">
                    ${icon('ok', 18)}
                    <div>Paid in full.</div>
                  </div>`
                : ''}
            </section>
            <section class="card card-pad">
              <h2 class="card-title">Order history</h2>
              <ol class="timeline">
                ${[...o.history].reverse().map(
                  (h, i) =>
                    html`<li class="${i === 0 ? 'now' : ''}">
                      <div class="row between wrap-gap">
                        <span class="pill st-${h.status}"
                          >${STATUS[h.status]}</span
                        ><span class="muted small">${fmtDMTime(h.at)}</span>
                      </div>
                      <div class="muted small">${h.by ? `by ${h.by}` : ''}</div>
                    </li>`
                )}
              </ol>
              <p class="muted small" style="margin-top:12px">
                Created ${fmtDate(o.createdAt)}, ${fmtTime(o.createdAt)}
                PHT${o.createdByName ? ` by ${o.createdByName}` : ''}. All times
                in Philippine time (PHT).
              </p>
            </section>
          </div>
        </div>`.toString()
    })
  }

  async function payDialog () {
    const d = openDialog({
      title: 'Record payment',
      body: html`<form id="payForm" novalidate>
        <p class="muted small">
          ${o.customerName} ·
          ${o.number == null ? 'New order' : `Order #${o.number}`}
        </p>
        <div class="kv" style="margin-top:8px">
          <span class="muted">Balance</span
          ><span class="strong red">${peso(o.balance)}</span>
        </div>
        <div class="field" style="margin-top:8px">
          <label for="payAmount">Amount received (₱)</label>
          <div class="prefix-wrap">
            <span class="prefix">₱</span
            ><input
              class="input num"
              id="payAmount"
              inputmode="numeric"
              autocomplete="off"
              value="${o.balance}"
            />
          </div>
          <div class="field-error" data-for="payAmount"></div>
        </div>
        <div class="kv">
          <span class="muted">Balance after payment</span
          ><span class="strong" id="payLeft"></span>
        </div>
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        { label: 'Record payment', kind: 'primary', submit: 'payForm' }
      ]
    })
    const input = $('#payAmount', d.el)
    const left = () => {
      $('#payLeft', d.el).textContent = peso(
        Math.max(0, o.balance - (parseInt(input.value, 10) || 0))
      )
    }
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 8)
      left()
    })
    input.select()
    left()
    $('#payForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const amount = parseInt(input.value, 10) || 0
      if (amount <= 0)
        return setFieldError(d.el, 'payAmount', 'Enter the amount received')
      d.setBusy(true, 'Saving...')
      try {
        await post('orders.pay', { id: o.id, amount })
        d.close(true)
        toast(`${peso(amount)} payment recorded`)
        load()
      } catch (e) {
        d.setBusy(false)
        setFieldError(d.el, 'payAmount', e.message)
      }
    })
  }

  async function cancelOrder () {
    const ok = await confirmDialog({
      title: 'Cancel this order?',
      danger: true,
      confirmLabel: 'Cancel order',
      cancelLabel: 'Keep order',
      body: html`<p class="muted">
          ${o.customerName} ·
          ${o.number == null ? 'New order' : `Order #${o.number}`} ·
          ${peso(o.total)}
        </p>
        <div class="alert alert-error">
          ${icon('warn', 18)}
          <div>
            The order will be removed from the order lists and reports. The
            record stays in the audit log. This cannot be undone.
          </div>
        </div>`
    })
    if (!ok) return
    try {
      await post('orders.cancel', { id: o.id })
      toast(`${o.number == null ? 'Order' : '#' + o.number} cancelled`)
      go('/orders')
    } catch (e) {
      toast(e.message, { kind: 'error' })
    }
  }

  const off = onAct(el, {
    retry: () => {
      error = null
      load()
    },
    pay: payDialog,
    status: async b => {
      const u = await pickStatus(b, o)
      if (u) {
        toast(`Status changed to ${STATUS[u.status]}`, { kind: 'info' })
        load()
      }
    },
    more: async b => {
      const v = await openMenu(
        b,
        [
          {
            value: 'cancel',
            danger: true,
            html: html`<span class="menu-row"
              >${icon('x', 18)} Cancel order</span
            >`
          }
        ],
        { align: 'right' }
      )
      if (v === 'cancel') cancelOrder()
    }
  })

  paint()
  await load()
  const stop = poll(() => load(true), 8000)
  return () => {
    dead = true
    stop()
    off()
  }
}
