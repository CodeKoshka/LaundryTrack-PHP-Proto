/**
 * orders page (hash route #/orders), the main working screen of the shop.
 *
 * what this page does:
 * - has three tabs: Today (orders created today), Unpaid (orders that still have a balance) and Unclaimed (orders that stayed in Ready for several days)
 * - the Today tab shows four summary cards: orders today, collected today, in progress and ready for pickup
 * - every row shows the order number, the customer, service and detergent, delivery or pickup, the total, paid or amount due, and the status. the status can be changed right from the row
 * - search by customer name, phone number or order number, and filter by status. both only filter the list that is already loaded
 * - a banner reminds the shop when there are unclaimed orders, with a View button that jumps to that tab
 * - it refreshes by itself every 8 seconds and only redraws when the data really changed
 *
 * functionality rules:
 * - which orders belong to which tab is decided by the server (orders.list), this page does not sort or check dates again
 * - how many days make an order unclaimed also comes from the server (unclaimedDays), 3 is only used until the first answer arrives
 * - switching tabs clears the search and the status filter and loads the new tab from the server
 * - In progress means Received, Washing or Drying. Ready for pickup means Ready. Collected today adds the amount paid of the listed orders
 * - an order without a number yet shows as New instead of a number
 *
 * backend calls used: orders.list (with the tab), and orders.status (through shared.js)
 */
import { get } from '../api.js'
import { go } from '../state.js'
import {
  html,
  icon,
  onAct,
  poll,
  preserveFocus,
  peso,
  plural,
  fmtDMTime,
  daysSince,
  phoneKey,
  pageTitle,
  stateCard,
  skeletonRows,
  toast,
  STATUS,
  STATUS_LIST,
  openMenu
} from '../ui.js'
import { statusButton, pickStatus } from './shared.js'

/**
 * mount is called by the app's page loader when the user opens #/orders.
 * el is the page container. this function draws into it and returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el) {
  //this block is the state of the page, it lives only in memory
  //this tab is the active tab, all is the Today tab and the other values are unpaid and unclaimed
  let tab = 'all'
  //this q is the text typed in the search box
  let q = ''
  //this statusFilter is one status code (received, washing, drying, ready or done), empty means all statuses
  let statusFilter = ''
  //this data is the full answer of orders.list, { orders, unclaimedCount, unclaimedDays }, null while loading
  let data = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this lastJson is the last answer as text, used to skip redraws that would change nothing
  let lastJson = ''
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false

  /**
   * loads the orders of the active tab and redraws the page.
   * quiet = false is a normal load (first open, new tab, retry): an error is shown on the page.
   * quiet = true is the background refresh every 8 seconds: it keeps the old list if it fails and skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    try {
      //this calls orders.list for the active tab, ako na bahala sa php nito, ang server ang pumipili kung anong mga order ang papasok sa bawat tab
      const d = await get('orders.list', { tab })
      if (dead) return
      const j = JSON.stringify(d)
      error = null
      //this skips the redraw when a background refresh brings the same data
      if (j === lastJson && quiet) return
      lastJson = j
      data = d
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

  /**
   * tells if order o passes the search box and the status filter.
   * search rules: the text is found in the customer name (capitals do not matter), or in the order number, or its digits are found in the phone number.
   * the status filter must match exactly when one is chosen. an empty search and an empty filter let every order pass.
   */
  const matches = o => {
    const text = q.trim().toLowerCase()
    const digits = phoneKey(q)
    //this okText is true when the search box is empty or the text is found in the name, in the order number or in the phone digits
    const okText =
      !text ||
      o.customerName.toLowerCase().includes(text) ||
      String(o.number ?? '').includes(text) ||
      (digits && phoneKey(o.customerPhone).includes(digits))
    return okText && (!statusFilter || o.status === statusFilter)
  }

  /**
   * builds one row of the list: order number, customer, service and detergent with delivery or pickup and the schedule, the money (total plus a Paid or amount due pill), the status button and an arrow.
   * the whole row is clickable and opens the order details.
   */
  const row = o => {
    //this unpaid is true when money is still owed on this order
    const unpaid = o.balance > 0
    //this on the Unclaimed tab the row shows how many days the order has been ready, the other tabs show nothing
    const readyDays = tab === 'unclaimed' ? daysSince(o.readySince) : 0
    return html`<div
      class="list-row row-link order-row"
      data-act="open"
      data-id="${o.id}"
      tabindex="0"
    >
      <div class="or-num strong">
        ${o.number == null ? 'New' : `#${o.number}`}
      </div>
      <div class="or-cust">
        <div class="strong">${o.customerName}</div>
        <div class="muted small">${o.customerPhone}</div>
      </div>
      <div class="or-svc">
        <div>${o.serviceName}</div>
        <div class="muted small">
          ${o.detergentName} ·
          ${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}${o.scheduledAt
            ? ` · ${fmtDMTime(o.scheduledAt)}`
            : ''}
        </div>
      </div>
      <div class="or-money">
        <div class="strong">${peso(o.total)}</div>
        ${unpaid
          ? html`<span class="pill pill-red">${peso(o.balance)} due</span>`
          : html`<span class="pill pill-green">Paid</span>`}
      </div>
      <div class="or-status">
        ${statusButton(o)}${readyDays > 0
          ? html`<div class="small red">
              Ready for ${plural(readyDays, 'day', 'days')}
            </div>`
          : ''}
      </div>
      <div class="or-go muted">${icon('right', 20)}</div>
    </div>`
  }

  /**
   * draws the whole page from the current state (tab, q, statusFilter, data, error).
   * it is safe to call as often as needed, it always rebuilds the same screen from the same state.
   */
  function paint () {
    preserveFocus(el, () => {
      //this is how many ready orders waited too long, it is used by the banner and the tab badge
      const unclaimedCount = data?.unclaimedCount ?? 0
      //this is the limit in days from the server, 3 is only the starting value before the first answer
      const days = data?.unclaimedDays ?? 3
      //this list is what the server sent for this tab
      const list = data ? data.orders : []
      //this shown is what is left after the search and the status filter
      const shown = list.filter(matches)
      //this body is the content of the card, the first rule that is true decides it: error, skeleton, empty message or the rows
      let body
      //this rule 1, the load failed, show the error card with Retry and a note that nothing was changed
      if (error) {
        body = stateCard({
          icon: 'wifiOff',
          error: true,
          retry: true,
          title: "We couldn't load your orders",
          text: error.message,
          footnote: 'No changes were made.'
        })
      //this rule 2, still loading
      } else if (!data) {
        body = skeletonRows(4)
      //this rule 3, nothing to show, the message depends on the tab when there are no orders at all, and says no match when orders exist but the search or the filter hides them
      } else if (shown.length === 0) {
        const none = list.length === 0
        body = stateCard({
          icon: 'orders',
          title: none
            ? {
                all: 'No orders yet today',
                unpaid: 'No unpaid orders',
                unclaimed: 'Nothing waiting to be claimed'
              }[tab]
            : 'No orders match your search',
          text: none
            ? {
                all: 'New orders appear here as soon as you save them.',
                unpaid: 'Orders with a balance will show up here.',
                unclaimed: `Orders that stay Ready for ${days} days or more appear here.`
              }[tab]
            : 'Try a different name, number, or status.'
        })
      //this rule 4, the table, one clickable row per order
      } else {
        body = html`<div class="list-head order-row">
            <span>Order</span><span>Customer</span><span>Service</span
            ><span>Total</span><span>Status</span><span></span>
          </div>
          ${shown.map(row)}`
      }

      //this summary cards, only for the Today tab. in progress counts received, washing and drying, ready counts ready, collected adds the amount paid of the listed orders
      const sum = (() => {
        if (tab !== 'all' || !data) return ''
        const inProgress = list.filter(o =>
          ['received', 'washing', 'drying'].includes(o.status)
        ).length
        const ready = list.filter(o => o.status === 'ready').length
        const collected = list.reduce((a, o) => a + o.amountPaid, 0)
        return html`<div class="grid cols-4 summary">
          <div class="card stat">
            <div class="stat-label">Orders today</div>
            <div class="stat-value">${list.length}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Collected today</div>
            <div class="stat-value accent-text">${peso(collected)}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">In progress</div>
            <div class="stat-value">${inProgress}</div>
          </div>
          <div class="card stat">
            <div class="stat-label">Ready for pickup</div>
            <div class="stat-value">${ready}</div>
          </div>
        </div>`
      })()

      //this owed is the total balance of every unpaid order, it is used only by the info line of the Unpaid tab
      const owed =
        tab === 'unpaid' ? list.reduce((a, o) => a + o.balance, 0) : 0
      const info =
        tab === 'unpaid' && data && list.length
          ? html`<p class="muted small tab-info">
              ${plural(list.length, 'order', 'orders')} with a balance ·
              ${peso(owed)} still to collect
            </p>`
          : ''

      //this renders the page: the title changes with the tab, then the New order button, the summary cards, the banner, the tabs, the info line and the list card
      el.innerHTML = html` <div class="page-head">
          ${pageTitle(
            'Orders',
            tab === 'all'
              ? "Today's laundry, from received to done."
              : tab === 'unpaid'
              ? 'Orders that still have a balance.'
              : `Ready for ${days} days or more.`
          )}
          <a class="btn btn-primary" href="#/orders/new"
            >${icon('plus', 18)} <span>New order</span></a
          >
        </div>
        ${sum}
        <!--this warning banner, shown on the other tabs when some orders are waiting to be claimed, View jumps to the Unclaimed tab-->
        ${unclaimedCount > 0 && tab !== 'unclaimed'
          ? html`<div class="banner banner-warn alert-card">
              ${icon('clock', 18)}
              <div class="grow">
                <strong
                  >${plural(unclaimedCount, 'order has', 'orders have')} not
                  been claimed.</strong
                >
                <span>Ready for ${days} days or more.</span>
              </div>
              <button
                class="btn btn-outline btn-sm"
                data-act="tab"
                data-tab="unclaimed"
              >
                View
              </button>
            </div>`
          : ''}
        <!--this the three tabs, the Unclaimed tab shows a count badge when orders are waiting-->
        <div class="tabs" role="tablist">
          <button
            class="tab ${tab === 'all' ? 'on' : ''}"
            role="tab"
            data-act="tab"
            data-tab="all"
          >
            Today
          </button>
          <button
            class="tab ${tab === 'unpaid' ? 'on' : ''}"
            role="tab"
            data-act="tab"
            data-tab="unpaid"
          >
            Unpaid
          </button>
          <button
            class="tab ${tab === 'unclaimed' ? 'on' : ''}"
            role="tab"
            data-act="tab"
            data-tab="unclaimed"
          >
            Unclaimed
            ${unclaimedCount > 0
              ? html`<span class="tab-count">${unclaimedCount}</span>`
              : ''}
          </button>
        </div>
        ${info}
        <!--this list card, the toolbar (search and status filter) shows only when there are orders and the footer shows the count and the time zone note-->
        <div class="card">
          ${data && list.length > 0
            ? html`<div class="toolbar">
                <div class="search">
                  ${icon('search', 18)}<input
                    class="input"
                    id="orderSearch"
                    placeholder="Search name, phone, or order number"
                    value="${q}"
                    autocomplete="off"
                  />
                </div>
                <button
                  class="input pick filter-pick"
                  id="statusFilter"
                  data-act="filter"
                  type="button"
                >
                  <span
                    >${statusFilter
                      ? STATUS[statusFilter]
                      : 'All statuses'}</span
                  >${icon('down', 18)}
                </button>
              </div>`
            : ''}
          ${body}
          ${data && shown.length
            ? html`<div class="card-foot">
                <span>${plural(shown.length, 'order', 'orders')}</span
                ><span>All times in Philippine time (PHT)</span>
              </div>`
            : ''}
        </div>`.toString()
    })
  }

  //this onAct handles every data-act click of the page: tab, open, retry, status and filter
  const off = onAct(el, {
    //this switching tabs clears the search and the filter, drops the old data and loads the new tab from the server
    tab: b => {
      tab = b.dataset.tab
      q = ''
      statusFilter = ''
      data = null
      lastJson = ''
      paint()
      load()
    },
    //this clicking a row opens the order details page
    open: r => go(`/orders/${r.dataset.id}`),
    retry: () => {
      error = null
      load()
    },
    //this status button inside a row, pickStatus (from shared.js) changes the status on the server and then the list reloads, the order is found in the loaded list first
    status: async b => {
      const o = data.orders.find(x => x.id === +b.dataset.id)
      if (!o) return
      const updated = await pickStatus(b, o)
      if (updated) {
        toast(
          `Order ${o.number == null ? '' : '#' + o.number + ' '}is now ${
            STATUS[updated.status]
          }`,
          { kind: 'info' }
        )
        load()
      }
    },
    //this status filter menu, an empty value means all statuses and undefined means the menu was closed without choosing so nothing changes
    filter: async b => {
      const v = await openMenu(
        b,
        [
          { value: '', label: 'All statuses' },
          ...STATUS_LIST.map(s => ({ value: s, label: STATUS[s] }))
        ],
        { align: 'fill' }
      )
      if (v !== undefined) {
        statusFilter = v
        paint()
      }
    }
  })
  //this live search, every key saves the text and redraws, it only filters the loaded list in the browser
  el.addEventListener('input', e => {
    if (e.target.id === 'orderSearch') {
      q = e.target.value
      paint()
    }
  })
  //this Enter on a focused row opens the order, for keyboard users
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches?.('.order-row[data-act="open"]'))
      go(`/orders/${e.target.dataset.id}`)
  })

  //this first draw shows the skeleton right away
  paint()
  //this first real load
  await load()
  //this quiet refresh every 8 seconds so new orders and status changes of other staff appear by themselves
  const stop = poll(() => load(true), 8000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling and removes the click listeners
  return () => {
    dead = true
    stop()
    off()
  }
}
