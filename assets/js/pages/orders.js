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

export default async function mount (el) {
  let tab = 'all'
  let q = ''
  let statusFilter = ''
  let data = null
  let error = null
  let lastJson = ''
  let dead = false

  const load = async (quiet = false) => {
    try {
      const d = await get('orders.list', { tab })
      if (dead) return
      const j = JSON.stringify(d)
      error = null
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

  const matches = o => {
    const text = q.trim().toLowerCase()
    const digits = phoneKey(q)
    const okText =
      !text ||
      o.customerName.toLowerCase().includes(text) ||
      String(o.number ?? '').includes(text) ||
      (digits && phoneKey(o.customerPhone).includes(digits))
    return okText && (!statusFilter || o.status === statusFilter)
  }

  const row = o => {
    const unpaid = o.balance > 0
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

  function paint () {
    preserveFocus(el, () => {
      const unclaimedCount = data?.unclaimedCount ?? 0
      const days = data?.unclaimedDays ?? 3
      const list = data ? data.orders : []
      const shown = list.filter(matches)
      let body
      if (error) {
        body = stateCard({
          icon: 'wifiOff',
          error: true,
          retry: true,
          title: "We couldn't load your orders",
          text: error.message,
          footnote: 'No changes were made.'
        })
      } else if (!data) {
        body = skeletonRows(4)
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
      } else {
        body = html`<div class="list-head order-row">
            <span>Order</span><span>Customer</span><span>Service</span
            ><span>Total</span><span>Status</span><span></span>
          </div>
          ${shown.map(row)}`
      }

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

      const owed =
        tab === 'unpaid' ? list.reduce((a, o) => a + o.balance, 0) : 0
      const info =
        tab === 'unpaid' && data && list.length
          ? html`<p class="muted small tab-info">
              ${plural(list.length, 'order', 'orders')} with a balance ·
              ${peso(owed)} still to collect
            </p>`
          : ''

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

  const off = onAct(el, {
    tab: b => {
      tab = b.dataset.tab
      q = ''
      statusFilter = ''
      data = null
      lastJson = ''
      paint()
      load()
    },
    open: r => go(`/orders/${r.dataset.id}`),
    retry: () => {
      error = null
      load()
    },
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
  el.addEventListener('input', e => {
    if (e.target.id === 'orderSearch') {
      q = e.target.value
      paint()
    }
  })
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches?.('.order-row[data-act="open"]'))
      go(`/orders/${e.target.dataset.id}`)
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
