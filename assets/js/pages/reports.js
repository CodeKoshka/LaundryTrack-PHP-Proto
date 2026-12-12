import { get } from '../api.js'
import { go } from '../state.js'
import {
  html,
  $,
  $$,
  icon,
  onAct,
  poll,
  peso,
  plural,
  fmtYmd,
  fmtYmdShort,
  fmtDate,
  todayYmd,
  addDaysYmd,
  dayOfMonth,
  pageTitle,
  stateCard,
  skeletonCard,
  toast,
  openDialog
} from '../ui.js'

export default async function mount (el) {
  let from = addDaysYmd(todayYmd(), -6)
  let to = todayYmd()
  let data = null
  let error = null
  let lastJson = ''
  let dead = false
  const minDate = () => addDaysYmd(todayYmd(), -730)

  const load = async (quiet = false) => {
    const key = `${from}|${to}`
    try {
      const d = await get('reports.range', { from, to })
      if (dead || key !== `${from}|${to}`) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      if (d.clamped)
        toast('Reports show up to 31 days at a time.', { kind: 'info' })
      from = d.from
      to = d.to // the server may have adjusted the range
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

  function chart (d) {
    const max = Math.max(1, ...d.collected, ...d.expenses)
    const n = d.days.length
    const step = n > 16 ? 2 : 1
    return html`<div class="chart" style="--n:${n}">
        <div class="chart-plot">
          ${d.days.map(
            (day, i) => html`<div
              class="bar-col"
              data-day="${i}"
              tabindex="0"
              aria-label="${fmtYmdShort(day)}: collected ${peso(
                d.collected[i]
              )}, expenses ${peso(d.expenses[i])}"
            >
              <span
                class="bar bar-in"
                style="height:${(d.collected[i] / max) * 100}%"
              ></span
              ><span
                class="bar bar-out"
                style="height:${(d.expenses[i] / max) * 100}%"
              ></span>
            </div>`
          )}
        </div>
        <div class="chart-axis">
          ${d.days.map(
            (day, i) =>
              html`<span>${i % step === 0 ? dayOfMonth(day) : ''}</span>`
          )}
        </div>
      </div>
      <div class="row wrap-gap legend">
        <span><i class="dot dot-in"></i> Collected</span
        ><span><i class="dot dot-out"></i> Expenses</span
        ><span class="muted small grow right">Tallest bar = ${peso(max)}</span>
      </div>`
  }

  function paint () {
    const head = html`<div class="page-head">
        ${pageTitle('Reports', 'See how your shop did over a period.')}
        <button
          class="btn btn-outline"
          data-act="export"
          ${data ? '' : 'disabled'}
        >
          ${icon('download', 18)} <span>Export</span>
        </button>
      </div>
      <div class="card card-pad range-card">
        <div class="range">
          <div class="field">
            <label for="rFrom">From</label
            ><input
              class="input"
              type="date"
              id="rFrom"
              value="${from}"
              min="${minDate()}"
              max="${todayYmd()}"
            />
          </div>
          <div class="field">
            <label for="rTo">To</label
            ><input
              class="input"
              type="date"
              id="rTo"
              value="${to}"
              min="${minDate()}"
              max="${todayYmd()}"
            />
          </div>
          <p class="muted small range-note">
            Up to 31 days at a time. Times are in Philippine time (PHT).
          </p>
        </div>
      </div>`
    if (error) {
      el.innerHTML = html`${head}
        <div class="card" style="margin-top:16px">
          ${stateCard({
            icon: 'wifiOff',
            error: true,
            retry: true,
            title: "We couldn't load this report",
            text: error.message,
            footnote: 'No changes were made.'
          })}
        </div>`.toString()
      return
    }
    if (!data) {
      el.innerHTML = html`${head}
        <div style="margin-top:16px">${skeletonCard()}</div>`.toString()
      return
    }
    const d = data
    const rangeText =
      from === to ? fmtYmd(from) : `${fmtYmdShort(from)} - ${fmtYmd(to)}`
    el.innerHTML = html`${head}
      <p class="strong" style="margin:20px 0 12px">${rangeText}</p>
      <div class="grid cols-4">
        <div class="card stat">
          <div class="stat-label">Customers</div>
          <div class="stat-value">${d.customers}</div>
          <div class="stat-note">
            ${plural(d.orderCount, 'order', 'orders')}
          </div>
        </div>
        <div class="card stat">
          <div class="stat-label">Collected</div>
          <div class="stat-value accent-text">${peso(d.totalCollected)}</div>
        </div>
        <div class="card stat">
          <div class="stat-label">Expenses</div>
          <div class="stat-value">${peso(d.totalExpenses)}</div>
          <div class="stat-note">
            ${plural(d.expenseCount, 'entry', 'entries')}
          </div>
        </div>
        <div class="card stat">
          <div class="stat-label">Net</div>
          <div class="stat-value ${d.net < 0 ? 'red' : ''}">${peso(d.net)}</div>
        </div>
      </div>
      <section class="card card-pad" style="margin-top:16px">
        <h2 class="card-title">Daily collected and expenses</h2>
        <div style="margin-top:16px">${chart(d)}</div>
      </section>
      <section class="card" style="margin-top:16px">
        <div class="card-head">
          <h2 class="card-title grow">Orders</h2>
          <span class="muted small"
            >${d.orderCount > d.orders.length
              ? `Latest ${d.orders.length} of ${d.orderCount}`
              : plural(d.orderCount, 'order', 'orders')}</span
          >
        </div>
        ${d.orders.length === 0
          ? stateCard({
              icon: 'reports',
              title: 'No orders in this period',
              text: 'Try a wider date range.'
            })
          : html` <div class="list-head rep-row">
                <span>Order</span><span>Customer</span><span>Date</span
                ><span class="right">Paid</span>
              </div>
              ${d.orders.map(
                o =>
                  html`<div
                    class="list-row row-link rep-row"
                    data-act="open"
                    data-id="${o.id}"
                    tabindex="0"
                  >
                    <span class="strong accent-text"
                      >${o.number == null ? 'New' : `#${o.number}`}</span
                    ><span>${o.customerName}</span
                    ><span class="muted">${fmtDate(o.createdAt)}</span
                    ><span class="right strong">${peso(o.amountPaid)}</span>
                  </div>`
              )}`}
      </section>`.toString()
  }

  function exportDialog () {
    let format = 'csv'
    const d = openDialog({
      title: 'Export report',
      body: html`<p class="muted small">
          ${fmtYmd(from)}${from === to ? '' : ` to ${fmtYmd(to)}`}
        </p>
        <div class="seg" id="fmtSeg" style="margin-top:12px">
          <button type="button" data-fmt="csv" class="on">CSV (Excel)</button
          ><button type="button" data-fmt="pdf">PDF</button>
        </div>
        <p class="muted small" id="fmtHelp" style="margin-top:8px"></p>
        <div class="switch-row" style="margin-top:12px">
          <div>
            <div class="strong">Include the list of orders</div>
            <div class="muted small">
              Adds each order's number, customer, date and amount paid.
            </div>
          </div>
          <input type="checkbox" class="switch" id="expOrders" checked />
        </div>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        { label: 'Export', kind: 'primary', value: true }
      ]
    })
    const help = () => {
      $('#fmtHelp', d.el).textContent =
        format === 'csv'
          ? 'Downloads a file you can open in Excel or Google Sheets.'
          : 'Opens a print view. Choose "Save as PDF" as the printer to keep a PDF.'
    }
    help()
    d.el.addEventListener('click', e => {
      const b = e.target.closest('[data-fmt]')
      if (!b) return
      format = b.dataset.fmt
      $$('#fmtSeg button', d.el).forEach(x => x.classList.toggle('on', x === b))
      help()
    })
    d.result.then(ok => {
      if (ok !== true) return
      const orders = $('#expOrders', d.el)?.checked ?? true
      const qs = new URLSearchParams({ from, to, orders: orders ? '1' : '0' })
      if (format === 'csv') {
        qs.set('a', 'reports.export')
        location.href = `api.php?${qs}`
      } else window.open(`report_print.php?${qs}`, '_blank', 'noopener')
    })
  }

  // tooltip for the chart bars.
  let tip = null
  const showTip = col => {
    hideTip()
    const i = +col.dataset.day
    tip = document.createElement('div')
    tip.className = 'tip'
    tip.innerHTML = html`<strong>${fmtYmd(data.days[i])}</strong><br />Collected
      ${peso(data.collected[i])}<br />Expenses ${peso(data.expenses[i])}`.toString()
    document.body.appendChild(tip)
    const r = col.getBoundingClientRect()
    const w = tip.offsetWidth
    tip.style.left =
      Math.max(
        8,
        Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)
      ) + 'px'
    tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px'
  }
  const hideTip = () => {
    tip?.remove()
    tip = null
  }
  el.addEventListener('pointerover', e => {
    const c = e.target.closest('.bar-col')
    if (c) showTip(c)
  })
  el.addEventListener('pointerout', e => {
    if (e.target.closest('.bar-col')) hideTip()
  })
  el.addEventListener('focusin', e => {
    const c = e.target.closest?.('.bar-col')
    if (c) showTip(c)
  })
  el.addEventListener('focusout', hideTip)

  el.addEventListener('change', e => {
    if (e.target.id !== 'rFrom' && e.target.id !== 'rTo') return
    let f = $('#rFrom', el).value,
      t = $('#rTo', el).value
    if (!f || !t) return
    if (f > t) [f, t] = [t, f]
    from = f
    to = t
    data = null
    lastJson = ''
    paint()
    load()
  })

  const off = onAct(el, {
    export: exportDialog,
    open: r => go(`/orders/${r.dataset.id}`),
    retry: () => {
      error = null
      load()
    }
  })
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches?.('.rep-row[data-act="open"]'))
      go(`/orders/${e.target.dataset.id}`)
  })

  paint()
  await load()
  const stop = poll(() => load(true), 20000)
  return () => {
    dead = true
    stop()
    off()
    hideTip()
  }
}
