import { get, post } from '../api.js'
import { S } from '../state.js'
import {
  html,
  $,
  raw,
  icon,
  onAct,
  poll,
  preserveFocus,
  peso,
  plural,
  fmtDM,
  fmtDate,
  ymd,
  todayYmd,
  addDaysYmd,
  phoneKey,
  pageTitle,
  stateCard,
  skeletonRows,
  toast,
  openDialog,
  confirmDialog,
  statusPill
} from '../ui.js'

/** "today", "yesterday", or the day and month. */
function ago (iso) {
  if (!iso) return '-'
  const d = ymd(iso)
  const t = todayYmd()
  return d === t ? 'Today' : d === addDaysYmd(t, -1) ? 'Yesterday' : fmtDM(iso)
}

export default async function mount (el) {
  let customers = null
  let error = null
  let q = ''
  let selKey = null
  let history = null // null while loading, otherwise {orders} or {error}
  let lastJson = ''
  let sheet = null // the dialog used on narrow screens
  let dead = false
  const wide = () => window.matchMedia('(min-width: 900px)').matches

  const load = async (quiet = false) => {
    try {
      const d = (await get('customers.list')).customers
      if (dead) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      customers = d
      paint()
    } catch (e) {
      if (dead) return
      if (!quiet || !customers) {
        error = e
        customers = null
        paint()
      }
    }
  }

  const selected = () => customers?.find(c => c.key === selKey) ?? null

  function historyBody (c) {
    const edit = html`<button
      class="btn btn-outline btn-sm"
      data-act="edit"
      data-key="${c.key}"
    >
      Edit customer
    </button>`
    // only owners can delete a customer.
    const del =
      S.user.role === 'owner'
        ? html`<button
            class="btn btn-outline btn-sm"
            style="color:var(--red)"
            data-act="delete"
            data-key="${c.key}"
          >
            Delete
          </button>`
        : ''
    let hist
    if (history === null) {
      hist = html`<span class="skeleton" style="width:120px;height:24px"></span
        ><span class="skeleton" style="width:100%;margin-top:16px"></span
        ><span class="skeleton" style="width:200px;margin-top:10px"></span>`
    } else if (history.error) {
      hist = html`<p class="muted">Order history could not be loaded.</p>`
    } else {
      const orders = history.orders
      const total = orders.reduce((a, o) => a + o.amountPaid, 0)
      hist = html`<div class="row between">
          <div>
            <div class="muted small">Total orders</div>
            <div class="stat-value" style="margin-top:2px">
              ${orders.length}
            </div>
          </div>
          <div class="right">
            <div class="muted small">Total collected</div>
            <div class="stat-value accent-text" style="margin-top:2px">
              ${peso(total)}
            </div>
          </div>
        </div>
        <hr class="divider" style="margin:16px 0" />
        <div class="strong">Order history</div>
        ${orders.length === 0
          ? html`<p class="muted" style="margin-top:8px">
              No orders found for this customer.
            </p>`
          : ''}
        ${orders.map(
          o => html`<a
            class="hist-row"
            href="#/orders/${o.id}"
            ${sheet ? raw('data-act="closeSheet"') : ''}
            ><div class="grow">
              <div class="strong small">
                ${o.number == null ? 'New' : `#${o.number}`} ·
                ${fmtDate(o.createdAt)}
              </div>
              <div class="muted small">
                ${o.serviceName} · ${o.detergentName}
              </div>
              <div style="margin-top:6px">${statusPill(o.status)}</div>
            </div>
            <span class="strong">${peso(o.amountPaid)}</span></a
          >`
        )}`
    }
    return html`<div class="row between top">
        <h2 class="card-title">${c.name}</h2>
        <div class="row wrap-gap">${edit}${del}</div>
      </div>
      <div class="muted" style="margin-top:4px">${c.phone}</div>
      ${c.address ? html`<div class="muted">${c.address}</div>` : ''}
      ${c.notes
        ? html`<div class="note-box">
            <div class="strong small">Customer notes</div>
            <div class="small">${c.notes}</div>
          </div>`
        : ''}
      <div style="margin-top:16px">${hist}</div>`
  }

  function paint () {
    preserveFocus(el, () => {
      const head = html`<div class="page-head">
        ${pageTitle(
          'Customers',
          'Find a customer and review their past orders.'
        )}
      </div>`
      const searchBox = html`<div class="toolbar">
        <div class="search">
          ${icon('search', 18)}<input
            class="input"
            id="custSearch"
            placeholder="Search name or phone"
            value="${q}"
            autocomplete="off"
          />
        </div>
      </div>`
      if (error) {
        el.innerHTML = html`${head}
          <div class="card">
            ${searchBox}${stateCard({
              icon: 'wifiOff',
              error: true,
              retry: true,
              title: "We couldn't load your customers",
              text: error.message,
              footnote: 'No changes were made.'
            })}
          </div>`.toString()
        return
      }
      const text = q.trim().toLowerCase()
      const digits = phoneKey(q)
      const shown = (customers ?? []).filter(
        c =>
          !text ||
          c.name.toLowerCase().includes(text) ||
          (digits && phoneKey(c.phone).includes(digits))
      )
      let list
      if (!customers) list = skeletonRows(6)
      else if (shown.length === 0) {
        list = stateCard({
          icon: 'customers',
          title:
            customers.length === 0
              ? 'No customers yet'
              : 'No customers match your search',
          text:
            customers.length === 0
              ? 'Customers appear here after their first order.'
              : 'Try a different name or phone number.'
        })
      } else {
        list = shown.map(
          c => html`<div
            class="list-row row-link cust-row ${wide() && selKey === c.key
              ? 'row-selected'
              : ''}"
            data-act="select"
            data-key="${c.key}"
            tabindex="0"
          >
            <div class="grow">
              <div class="strong">${c.name}</div>
              <div class="muted small">${c.phone}</div>
            </div>
            <div class="right">
              <div class="muted small">Last order</div>
              <div class="strong small">${ago(c.lastOrderAt)}</div>
            </div>
            <span class="muted">${icon('right', 20)}</span>
          </div>`
        )
      }
      const sel = selected()
      const side = !customers
        ? skeletonRows(2)
        : sel
        ? historyBody(sel)
        : html`<p class="muted">Select a customer to see their orders.</p>`
      el.innerHTML = html`${head}
        <div class="grid cols-5-4">
          <div class="card">
            ${searchBox}${customers
              ? html`<div class="count-line muted small">
                  ${plural(shown.length, 'customer', 'customers')}
                </div>`
              : ''}${list}
          </div>
          <div class="card card-pad only-wide side-card">${side}</div>
        </div>`.toString()
      if (sheet && sel) {
        const b = $('.dlg-body', sheet.el)
        if (b) b.innerHTML = historyBody(sel).toString()
      }
    })
  }

  async function select (key) {
    selKey = key
    history = null
    paint()
    if (!wide() && !sheet) {
      sheet = openDialog({
        title: 'Customer',
        width: 520,
        body: html`<div></div>`
      })
      sheet.result.then(() => {
        sheet = null
      })
      paint()
    }
    try {
      const orders = (await get('customers.orders', { key })).orders
      if (dead || selKey !== key) return
      history = { orders }
    } catch (e) {
      if (dead || selKey !== key) return
      history = { error: e }
    }
    paint()
  }

  function editDialog (c) {
    const d = openDialog({
      title: 'Edit customer',
      width: 440,
      body: html`<form id="custForm" novalidate>
        <p class="muted small">
          Update ${c.name.split(' ')[0]}'s contact details and preferences.
        </p>
        <div class="field" style="margin-top:12px">
          <label for="cName">Name</label
          ><input
            class="input"
            id="cName"
            value="${c.name}"
            autocomplete="off"
          />
        </div>
        <div class="field">
          <label for="cPhone">Phone</label
          ><input class="input" id="cPhone" value="${c.phone}" disabled />
          <div class="field-help">
            The phone number links this customer's orders, so it can't be
            changed.
          </div>
        </div>
        <div class="field">
          <label for="cAddress">Address</label
          ><input
            class="input"
            id="cAddress"
            value="${c.address}"
            autocomplete="off"
          />
        </div>
        <div class="field">
          <label for="cNotes">Notes</label
          ><textarea class="input" id="cNotes" rows="3">${c.notes}</textarea>
        </div>
      </form>`,
      actions: [
        { label: 'Cancel', kind: 'outline', value: false },
        { label: 'Save', kind: 'primary', submit: 'custForm' }
      ]
    })
    $('#custForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      d.setBusy(true, 'Saving...')
      try {
        await post('customers.update', {
          key: c.key,
          name: $('#cName', d.el).value.trim(),
          address: $('#cAddress', d.el).value.trim(),
          notes: $('#cNotes', d.el).value.trim()
        })
        d.close(true)
        toast('Customer details saved')
        load()
      } catch (e) {
        d.setBusy(false)
        toast(e.message, { kind: 'error' })
      }
    })
  }

  async function deleteCustomer (c) {
    const ok = await confirmDialog({
      title: 'Delete customer?',
      danger: true,
      confirmLabel: 'Delete',
      body: html`<p class="muted">${c.name} · ${c.phone}</p>
        <div class="alert alert-error">
          ${icon('warn', 18)}
          <div>
            ${c.name} is removed from your customer
            list.${c.orderCount > 0
              ? ` Their ${plural(
                  c.orderCount,
                  'past order',
                  'past orders'
                )} stay in your reports and the audit log.`
              : ''}
            If this phone number orders again, the customer is added back as a
            new one.
          </div>
        </div>`
    })
    if (!ok) return
    try {
      await post('customers.delete', { key: c.key })
      if (selKey === c.key) {
        selKey = null
        history = null
        sheet?.close()
      }
      toast('Customer deleted')
      load()
    } catch (e) {
      toast(e.message, { kind: 'error' })
    }
  }

  const off = onAct(el, {
    select: r => select(r.dataset.key),
    delete: b => {
      const c = customers.find(x => x.key === b.dataset.key)
      if (c) deleteCustomer(c)
    },
    edit: b => {
      const c = customers.find(x => x.key === b.dataset.key)
      if (c) editDialog(c)
    },
    retry: () => {
      error = null
      load()
    }
  })
  document.addEventListener('click', onSheetClick)
  function onSheetClick (e) {
    if (!sheet || !sheet.el.contains(e.target)) return
    const edit = e.target.closest('[data-act="edit"]')
    if (edit) {
      const c = customers.find(x => x.key === edit.dataset.key)
      if (c) editDialog(c)
    }
    const del = e.target.closest('[data-act="delete"]')
    if (del) {
      const c = customers.find(x => x.key === del.dataset.key)
      if (c) deleteCustomer(c)
    }
    if (e.target.closest('[data-act="closeSheet"]')) sheet.close()
  }
  el.addEventListener('input', e => {
    if (e.target.id === 'custSearch') {
      q = e.target.value.trim()
      paint()
    }
  })
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches?.('.cust-row'))
      select(e.target.dataset.key)
  })

  paint()
  await load()
  const stop = poll(() => load(true), 15000)
  return () => {
    dead = true
    stop()
    off()
    document.removeEventListener('click', onSheetClick)
    sheet?.close()
  }
}
