/**
 * reports page (hash route #/reports), part of the owner area.
 *
 * what this page does:
 * - the owner picks a date range (From and To) and sees four cards: Customers (with the order count), Collected, Expenses (with the entry count) and Net
 * - a bar chart shows, for every day of the range, how much was collected and how much was spent
 * - a table lists the orders of the range, each row opens that order
 * - the Export button downloads the report as CSV (opens in Excel or Google Sheets) or opens a print view for PDF
 * - it refreshes by itself every 20 seconds and only redraws when the data really changed
 *
 * functionality rules:
 * - the default range is the last 7 days (today and the 6 days before)
 * - the dates go from today back to 730 days ago, and a report shows up to 31 days at a time, the server cuts longer ranges and the page tells the user with a toast
 * - if From is later than To, the two dates are swapped
 * - Net is Collected minus Expenses and it turns red when it is negative
 * - the chart bars are drawn as a percent of the tallest value of the whole range, so the tallest bar always reaches the top, and the legend says how much that is
 * - the orders table shows only the latest orders when there are many (Latest x of y)
 * - all times are Philippine time (PHT)
 *
 * backend calls used: reports.range, plus reports.export (api.php) and report_print.php for the export
 */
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

/**
 * mount is called by the app's page loader when the user opens #/reports.
 * el is the page container. this function draws into it and returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el) {
  //this block is the state of the page, it lives only in memory
  //this from and to are the report range as YYYY-MM-DD text, by default the last 7 days
  let from = addDaysYmd(todayYmd(), -6)
  let to = todayYmd()
  //this data is the full answer of reports.range, null while loading
  let data = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this lastJson is the last answer as text, used to skip redraws that would change nothing
  let lastJson = ''
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false
  //this is the oldest date allowed, 730 days back from today, it is a function so it stays correct if the page is left open past midnight
  const minDate = () => addDaysYmd(todayYmd(), -730)

  /**
   * loads the report of the chosen range and redraws the page.
   * quiet = false is a normal load (first open, new range, retry): an error is shown on the page.
   * quiet = true is the background refresh every 20 seconds: it keeps the old report if it fails and skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    //this key names the range of this request, if the range changes before the answer arrives the answer is dropped
    const key = `${from}|${to}`
    try {
      //this calls reports.range, ako na bahala sa php nito, ang ibabalik: from, to, clamped, days, collected, expenses, customers, orderCount, totalCollected, totalExpenses, expenseCount, net at orders
      const d = await get('reports.range', { from, to })
      //this drops the answer when the page was closed or the range was changed meanwhile
      if (dead || key !== `${from}|${to}`) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      //this the server limits a report to 31 days, when it had to cut the range the user is told with a toast
      if (d.clamped)
        toast('Reports show up to 31 days at a time.', { kind: 'info' })
      //this the server may adjust the range, for example when it was cut to 31 days, so the dates are taken back from the answer, this keeps the pickers and the report in agreement
      from = d.from
      to = d.to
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
   * builds the bar chart html for the loaded report d.
   * every day has two bars, collected and expenses. a bar height is a percent of the tallest value of the whole range.
   * with more than 16 days only every second day number is written under the bars.
   * every column can be focused with the keyboard and shows a tooltip with the exact amounts.
   */
  function chart (d) {
    //this is the tallest value of the whole chart, it starts at 1 so there is never a division by zero when every value is 0
    const max = Math.max(1, ...d.collected, ...d.expenses)
    const n = d.days.length
    //this with many days the day numbers would touch each other, so only every second one is shown
    const step = n > 16 ? 2 : 1
    return html`<div class="chart" style="--n:${n}">
        <!--this the bars, two per day, collected and expenses, each column also works as a keyboard focus target for its tooltip-->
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
        <!--this the day numbers under the bars-->
        <div class="chart-axis">
          ${d.days.map(
            (day, i) =>
              html`<span>${i % step === 0 ? dayOfMonth(day) : ''}</span>`
          )}
        </div>
      </div>
      <!--this legend, and the value of the tallest bar so the scale of the chart is clear-->
      <div class="row wrap-gap legend">
        <span><i class="dot dot-in"></i> Collected</span
        ><span><i class="dot dot-out"></i> Expenses</span
        ><span class="muted small grow right">Tallest bar = ${peso(max)}</span>
      </div>`
  }

  /**
   * draws the whole page: the header with the Export button and the date range, then the error card, the skeleton or the report.
   * the header is drawn on every screen so the user can always change the range.
   */
  function paint () {
    //this head holds the title, the Export button (disabled until data is loaded) and the From and To pickers, the three screens below all use it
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
      <!--this date range card, up to 31 days at a time and the dates can be up to 730 days old-->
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
    //this error screen keeps the head so the user can try another range, Retry loads again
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
    //this loading screen
    if (!data) {
      el.innerHTML = html`${head}
        <div style="margin-top:16px">${skeletonCard()}</div>`.toString()
      return
    }
    //this d is a short name for the loaded report
    const d = data
    //this is the text above the cards, one date when from and to are the same, otherwise from and to
    const rangeText =
      from === to ? fmtYmd(from) : `${fmtYmdShort(from)} - ${fmtYmd(to)}`
    //this renders the report: the summary cards, the chart and the orders table
    el.innerHTML = html`${head}
      <p class="strong" style="margin:20px 0 12px">${rangeText}</p>
      <!--this four summary cards: Customers with the order count, Collected, Expenses with the entry count and Net, which turns red when it is negative-->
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
      <!--this chart card-->
      <section class="card card-pad" style="margin-top:16px">
        <h2 class="card-title">Daily collected and expenses</h2>
        <div style="margin-top:16px">${chart(d)}</div>
      </section>
      <!--this orders table, the server sends only the latest orders (Latest x of y) and each row opens that order-->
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

  /**
   * opens the Export report dialog for the range that is on screen.
   * the user picks CSV (a file for Excel or Google Sheets) or PDF (a print view), and a switch decides if the list of orders is included.
   */
  function exportDialog () {
    //this format starts as csv, the other choice is pdf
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
    //this the helper text under the format buttons changes with the chosen format
    const help = () => {
      $('#fmtHelp', d.el).textContent =
        format === 'csv'
          ? 'Downloads a file you can open in Excel or Google Sheets.'
          : 'Opens a print view. Choose "Save as PDF" as the printer to keep a PDF.'
    }
    help()
    //this the format buttons work like a segmented control, only the clicked one gets the on style
    d.el.addEventListener('click', e => {
      const b = e.target.closest('[data-fmt]')
      if (!b) return
      format = b.dataset.fmt
      $$('#fmtSeg button', d.el).forEach(x => x.classList.toggle('on', x === b))
      help()
    })
    //this runs after the dialog closes, ok is true only when Export was pressed, nothing happens on Cancel
    d.result.then(ok => {
      if (ok !== true) return
      //this reads the include orders switch after the dialog closed, true when it cannot be found
      const orders = $('#expOrders', d.el)?.checked ?? true
      //this is the query string for the server, orders is 1 or 0
      const qs = new URLSearchParams({ from, to, orders: orders ? '1' : '0' })
      //this CSV makes the browser go to api.php with a=reports.export, the server answers with a file download and the page stays here, PDF opens report_print.php in a new tab (noopener) and the user prints it with Save as PDF, ako na bahala sa php ng dalawang yan
      if (format === 'csv') {
        qs.set('a', 'reports.export')
        location.href = `api.php?${qs}`
      } else window.open(`report_print.php?${qs}`, '_blank', 'noopener')
    })
  }

  //this block is the tooltip of the chart bars, one floating box added to the page body when the mouse is over a bar or a bar has the focus, and removed when it leaves
  //this tip keeps the tooltip element so it can be removed later
  let tip = null
  /**
   * shows the tooltip for the bar column col, with the date, the collected amount and the expenses.
   * it is placed above the column, centered, and kept at least 8px inside the window on every side.
   */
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
  //this mouse and touch hover show the tooltip and pointerout hides it, focusin and focusout do the same for people who use the keyboard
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

  //this From or To changed, if they are backwards they are swapped, then the report is loaded again as a normal load
  el.addEventListener('change', e => {
    if (e.target.id !== 'rFrom' && e.target.id !== 'rTo') return
    let f = $('#rFrom', el).value,
      t = $('#rTo', el).value
    if (!f || !t) return
    //this the dates are YYYY-MM-DD text so a normal comparison is enough to find out if they are backwards
    if (f > t) [f, t] = [t, f]
    from = f
    to = t
    data = null
    lastJson = ''
    paint()
    load()
  })

  //this onAct handles every data-act click of the page: export, open (a row of the orders table) and retry
  const off = onAct(el, {
    //this the Export button opens the export dialog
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

  //this first draw shows the skeleton right away
  paint()
  //this first real load
  await load()
  //this quiet refresh every 20 seconds, a report changes less often than the order list so a slower refresh is enough
  const stop = poll(() => load(true), 20000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling, removes the click listeners and also removes the tooltip if one is showing
  return () => {
    dead = true
    stop()
    off()
    hideTip()
  }
}
