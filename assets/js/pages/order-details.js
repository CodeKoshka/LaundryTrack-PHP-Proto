/**
 * order details page (hash route #/orders/:id).
 *
 * what this page does:
 * - shows one order in full: customer with Call and Text buttons, laundry (service, detergent, delivery or pickup and its schedule), payment (total, paid, balance) and the status history timeline
 * - the owner and the staff can change the status from the status button, record a payment, open the claim slip, edit the order, or cancel it from the three dots menu
 * - it refreshes by itself every 8 seconds and only redraws when the data changed
 *
 * functionality rules:
 * - a cancelled order shows a red notice and hides every action button. cancelling is permanent, it removes the order from the order lists and the reports and the record stays in the audit log
 * - Record payment appears only while there is a balance. the amount starts as the full balance and must be more than 0, and the dialog shows the balance after the payment. when the balance is 0 the page shows Paid in full instead
 * - an order that stays in Ready for one day or more shows a reminder to tell the customer to claim it, the days are counted from the last time the status became Ready
 * - a 404 from the server means the order does not exist or is not allowed, so Retry is hidden for it
 * - the history is shown newest first and the first item is marked as the current one
 *
 * backend calls used: orders.get, orders.pay, orders.cancel, and orders.status (through shared.js)
 */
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

/**
 * mount is called by the app's page loader when the user opens an order.
 * params[0] is the order id taken from the url, for example 12 in #/orders/12.
 * it returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el, params) {
  //this is the order id from the url, turned into a number
  const id = Number(params[0])
  //this o is the order from the server with its history, null until it is loaded
  let o = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this lastJson is the last answer as text, used to skip redraws when nothing changed
  let lastJson = ''
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false

  /**
   * loads the order and redraws the page.
   * quiet = false is a normal load (first open, retry, after an action): an error is shown on the page.
   * quiet = true is the background refresh every 8 seconds: it keeps the old screen if it fails and skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    try {
      //this calls orders.get, ako na bahala sa php nito, kasama dapat ang history, balance, serviceName, detergentName at ang mga charge
      const d = (await get('orders.get', { id })).order
      if (dead) return
      const j = JSON.stringify(d)
      //this skips the redraw when nothing changed, it matters here because the page refreshes every 8 seconds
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

  //this builds a tel link, only digits and the plus sign are kept so spaces and dashes cannot break the call link
  const tel = n => 'tel:' + n.replace(/[^\d+]/g, '')

  /**
   * draws the page from the current state. there are three screens: the error screen, the loading skeleton and the full details.
   */
  function paint () {
    preserveFocus(el, () => {
      //this error screen, a 404 means the order does not exist or is not allowed, so Retry is hidden then, Retry only helps for network problems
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
      //this loading screen
      if (!o) {
        el.innerHTML = skeletonCard().toString()
        return
      }
      //this label is used in titles, an order without a number yet is called New order
      const label = o.number == null ? 'New order' : `Order #${o.number}`
      //this delivery is true for delivery orders, it changes the labels and shows the address
      const delivery = o.fulfillment === 'delivery'
      //this counts how many days the order has been waiting in Ready, from the last time its status became ready (the last ready entry of the history), or from the creation date when that entry is missing, cancelled orders and other statuses give 0
      const readyDays =
        o.status === 'ready' && !o.cancelled
          ? daysSince(
              o.history.filter(h => h.status === 'ready').pop()?.at ??
                o.createdAt
            )
          : 0
      //this renders the page: the header with the action buttons, the cancelled notice when needed, and two columns of cards
      el.innerHTML = html` <div class="page-head">
          <div>${pageTitle(label, `Orders / ${o.customerName}`)}</div>
          <div class="row wrap-gap head-actions">
            <a class="btn btn-outline" href="#/orders"
              >${icon('back', 18)} Back</a
            >
            <!--this action buttons, hidden for cancelled orders because a cancelled order cannot be changed-->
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
        <!--this red notice, only for cancelled orders-->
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
        <!--this two columns, the left has the customer and the laundry, the right has the payment and the history-->
        <div class="grid cols-2 details-grid">
          <div class="stack">
            <!--this customer card, name and phone, the status button and the Call and Text buttons-->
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
              <!--this reminder shows after one full day in Ready-->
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
            <!--this laundry card, service, detergent, the pickup or delivery schedule and the delivery address-->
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
            <!--this payment card, total, paid, balance, the date of the last payment and the Record payment button-->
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
              <!--this Record payment button shows only while money is still owed, and Paid in full shows when the balance is 0, both are hidden for cancelled orders-->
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
            <!--this history card, every status change with the time and who made it-->
            <section class="card card-pad">
              <h2 class="card-title">Order history</h2>
              <!--this timeline, newest first because the list is reversed, the first item gets the now style-->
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

  /**
   * opens the Record payment dialog.
   * the amount starts as the full balance, only digits are accepted (8 at most) and it must be more than 0.
   * the line Balance after payment is updated while typing and never goes below 0.
   * saving calls orders.pay and then the order is loaded again.
   */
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
    //this input is the amount box
    const input = $('#payAmount', d.el)
    //this shows the balance after the payment, it never goes below 0 even if more than the balance is typed
    const left = () => {
      $('#payLeft', d.el).textContent = peso(
        Math.max(0, o.balance - (parseInt(input.value, 10) || 0))
      )
    }
    //this keeps digits only, 8 at most, and updates the balance after payment line while typing
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 8)
      left()
    })
    //this selects the suggested full balance so typing replaces it
    input.select()
    left()
    //this submit rule, the amount must be more than 0, and the message shows under the field and not as a toast
    $('#payForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      clearFieldErrors(d.el)
      const amount = parseInt(input.value, 10) || 0
      if (amount <= 0)
        return setFieldError(d.el, 'payAmount', 'Enter the amount received')
      d.setBusy(true, 'Saving...')
      try {
        //this sends only the order id and the amount received, ako na bahala sa php dito, lalo na kung sobra ang bayad kaysa sa balance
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

  /**
   * asks for confirmation and then cancels the order.
   * the dialog warns that the order disappears from the order lists and the reports, that the record stays in the audit log and that it cannot be undone.
   * the buttons are Cancel order and Keep order. after cancelling, the user goes back to the orders list.
   */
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
    //this the user chose Keep order, nothing changes
    if (!ok) return
    try {
      await post('orders.cancel', { id: o.id })
      toast(`${o.number == null ? 'Order' : '#' + o.number} cancelled`)
      //this goes back to the orders list because a cancelled order no longer appears there
      go('/orders')
    } catch (e) {
      toast(e.message, { kind: 'error' })
    }
  }

  //this onAct handles every data-act button of the page: retry, pay, status and more
  const off = onAct(el, {
    retry: () => {
      error = null
      load()
    },
    //this Record payment button
    pay: payDialog,
    //this status button, pickStatus from shared.js opens the menu and gives back the updated order when the status really changed, then the page reloads
    status: async b => {
      const u = await pickStatus(b, o)
      if (u) {
        toast(`Status changed to ${STATUS[u.status]}`, { kind: 'info' })
        load()
      }
    },
    //this three dots button, for now the menu has one item only, Cancel order, in red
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

  //this first draw shows the skeleton because o is still null
  paint()
  //this first real load
  await load()
  //this quiet refresh every 8 seconds so status changes and payments made by other staff show up by themselves
  const stop = poll(() => load(true), 8000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling and removes the click listeners
  return () => {
    dead = true
    stop()
    off()
  }
}
