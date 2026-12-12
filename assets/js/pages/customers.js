/**
 * customers page (hash route #/customers).
 *
 * what this page does:
 * - lists every customer of the shop with the day of the last order, and a search box that finds by name or by phone number
 * - clicking a customer shows their details and order history, in a side card on wide screens (900px and up) or in a dialog on narrow screens
 * - the owner and the staff can edit a customer (name, address, notes), only the owner can delete one
 * - the list refreshes by itself every 15 seconds and only redraws when the data really changed
 *
 * functionality rules:
 * - customers are created by the system after the first order of a phone number, this page has no Add customer button on purpose
 * - the phone number is the key that links a customer to their orders, so it cannot be edited
 * - the search works on the list that is already loaded, by name (capitals do not matter) or by phone digits, it never calls the server
 * - Total collected in the history is the sum of what the customer really paid (amountPaid), unpaid balances are not counted
 * - deleting removes only the customer record. past orders stay in the reports and in the audit log, and if the same phone orders again a new customer record is created
 * - Last order shows Today, Yesterday or the day and month
 *
 * backend calls used: customers.list, customers.orders (by key), customers.update, customers.delete
 */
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

/**
 * turns the date of the last order into a short friendly word for the list: Today, Yesterday, or the day and month.
 * a customer with no date at all shows a plain hyphen.
 */
function ago (iso) {
  if (!iso) return '-'
  //this ymd cuts the time away so only the calendar day is compared
  const d = ymd(iso)
  const t = todayYmd()
  //this compares with today and with yesterday, anything older shows as day and month
  return d === t ? 'Today' : d === addDaysYmd(t, -1) ? 'Yesterday' : fmtDM(iso)
}

/**
 * mount is called by the app's page loader when the user opens #/customers.
 * el is the page container. this function draws into it and returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el) {
  //this block is the state of the page, it lives only in memory
  //this customers is the full list from the server, null while it is loading
  let customers = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this q is the text typed in the search box
  let q = ''
  //this selKey is the key (the phone digits) of the selected customer, it decides whose history is shown
  let selKey = null
  //this history is the order history of the selected customer, null while loading, {orders} when loaded or {error} when it failed
  let history = null
  //this lastJson is the last answer as text, the quiet refresh compares with it and skips the redraw when nothing changed
  let lastJson = ''
  //this sheet is the dialog that replaces the side card on narrow screens, null when it is closed
  let sheet = null
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false
  //this wide is true on screens of 900px or more, there the history shows in the side card, on smaller screens it opens in a dialog (sheet)
  const wide = () => window.matchMedia('(min-width: 900px)').matches

  /**
   * loads the customer list and redraws the page.
   * quiet = false is a normal load (first open, retry or after a save): an error is shown on the page.
   * quiet = true is the background refresh every 15 seconds: it keeps the old list on screen if it fails and it skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    try {
      //this calls customers.list, ako na bahala sa php nito, dapat bawat customer ay may key, name, phone, address, notes, orderCount at lastOrderAt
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

  //this finds the selected customer in the list again every time, so after a refresh the panel shows fresh data and not an old copy
  const selected = () => customers?.find(c => c.key === selKey) ?? null

  /**
   * builds the content of the customer panel for customer c. the same html is used by the side card and by the dialog.
   * it has the name, the contact details, the notes, the Edit and Delete buttons, the totals and the order history.
   */
  function historyBody (c) {
    //this Edit customer button, every person who can open this page may edit
    const edit = html`<button
      class="btn btn-outline btn-sm"
      data-act="edit"
      data-key="${c.key}"
    >
      Edit customer
    </button>`
    //this the Delete button is built only for owners and staff never see it, the server must check the role too because hiding a button is not security, ako na bahala sa php dyan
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
    //this hist is the lower part of the panel, it depends on history: loading skeleton, a short error text, or the totals and the order rows
    let hist
    //this still loading, three skeleton bars
    if (history === null) {
      hist = html`<span class="skeleton" style="width:120px;height:24px"></span
        ><span class="skeleton" style="width:100%;margin-top:16px"></span
        ><span class="skeleton" style="width:200px;margin-top:10px"></span>`
    //this the history request failed, the rest of the panel (details and buttons) still works
    } else if (history.error) {
      hist = html`<p class="muted">Order history could not be loaded.</p>`
    //this loaded, show the totals and one clickable row per order. inside the dialog each row also gets data-act closeSheet, so the dialog closes when the user jumps to that order
    } else {
      const orders = history.orders
      //this Total collected adds amountPaid of every order, so a balance that is still unpaid is not counted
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
        <!--this order history list, one clickable row per order with number, date, service, detergent, status and the amount paid-->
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
      <!--this address and notes only show when they are filled in-->
      ${c.address ? html`<div class="muted">${c.address}</div>` : ''}
      ${c.notes
        ? html`<div class="note-box">
            <div class="strong small">Customer notes</div>
            <div class="small">${c.notes}</div>
          </div>`
        : ''}
      <!--this the history part that was built above-->
      <div style="margin-top:16px">${hist}</div>`
  }

  /**
   * draws the whole page: the header, the search box, the customer list on the left and the side card on the right (wide screens only).
   * it is safe to call as often as needed, it always rebuilds the same screen from the same state.
   */
  function paint () {
    //this keeps the focus and the cursor in the search box while the page is redrawn on every key press
    preserveFocus(el, () => {
      //this head and searchBox are small pieces reused by the normal screen and by the error screen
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
      //this error screen, the search box stays and the retry card says that no changes were made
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
      //this the search works in two ways at once, text matches a part of the name ignoring capitals and digits matches a part of the phone number
      const text = q.trim().toLowerCase()
      //this phoneKey keeps only the digits, so 0917 123 and 0917-123 find the same phone, it is empty when the search has no digits
      const digits = phoneKey(q)
      //this a customer is shown when the box is empty, or the name has the text, or the digits are inside the phone, digits must not be empty or every customer would match
      const shown = (customers ?? []).filter(
        c =>
          !text ||
          c.name.toLowerCase().includes(text) ||
          (digits && phoneKey(c.phone).includes(digits))
      )
      //this list is the content of the left card: skeleton, an empty message, or one row per customer
      let list
      //this still loading
      if (!customers) list = skeletonRows(6)
      //this two different empty messages, no customers at all yet, or the search found nothing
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
      //this one clickable row per customer with name, phone and the last order day. the row is highlighted only on wide screens because on narrow screens the dialog covers the list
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
      //this sel is the customer shown in the side card, null when nothing is selected
      const sel = selected()
      //this side card content: skeleton, the customer details with history, or a hint to select a customer
      const side = !customers
        ? skeletonRows(2)
        : sel
        ? historyBody(sel)
        : html`<p class="muted">Select a customer to see their orders.</p>`
      //this normal render, two columns, the left card has the search, the count and the list, the right card is the side card (only-wide hides it on narrow screens)
      el.innerHTML = html`${head}
        <!--this two columns, the customer list on the left and the selected customer on the right-->
        <div class="grid cols-5-4">
          <div class="card">
            ${searchBox}${customers
              ? html`<div class="count-line muted small">
                  ${plural(shown.length, 'customer', 'customers')}
                </div>`
              : ''}${list}
          </div>
          <!--this side card, hidden on narrow screens where the dialog is used instead-->
          <div class="card card-pad only-wide side-card">${side}</div>
        </div>`.toString()
      //this when the dialog is open its body is refreshed here too, because the dialog lives outside el and the render above cannot reach it
      if (sheet && sel) {
        const b = $('.dlg-body', sheet.el)
        if (b) b.innerHTML = historyBody(sel).toString()
      }
    })
  }

  /**
   * selects the customer with this key and loads their order history.
   * steps: remember the key, show the skeleton, open the dialog on narrow screens, fetch the orders, then draw the history.
   * if the user clicks another customer (or leaves) while the request is running, the late answer is thrown away.
   */
  async function select (key) {
    selKey = key
    history = null
    paint()
    //this on narrow screens the dialog opens only once, if it is already open it is reused
    if (!wide() && !sheet) {
      sheet = openDialog({
        title: 'Customer',
        width: 520,
        body: html`<div></div>`
      })
      //this when the user closes the dialog it is forgotten, so a new one can open next time
      sheet.result.then(() => {
        sheet = null
      })
      paint()
    }
    try {
      //this fetches the orders of this customer (linked by the phone key), ako na bahala sa php ng customers.orders
      const orders = (await get('customers.orders', { key })).orders
      //this ignores the answer when the page was closed or another customer was clicked while waiting
      if (dead || selKey !== key) return
      history = { orders }
    } catch (e) {
      //this same check for a failed request
      if (dead || selKey !== key) return
      history = { error: e }
    }
    paint()
  }

  /**
   * opens the Edit customer dialog for customer c.
   * name, address and notes can be changed. the phone is disabled because it links the orders to this customer.
   * saving calls customers.update, then the list is loaded again.
   */
  function editDialog (c) {
    //this openDialog gives back d, d.el is the dialog element, d.setBusy locks the buttons while saving, d.close closes it and d.result is a promise that ends when the dialog closes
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
          <!--this phone box is disabled on purpose, the phone is the key that links the orders to this customer-->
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
    //this save handler, the Save button in the dialog footer submits the form by its id (custForm)
    $('#custForm', d.el).addEventListener('submit', async ev => {
      ev.preventDefault()
      //this locks the dialog while the request runs so a double click cannot save twice
      d.setBusy(true, 'Saving...')
      try {
        //this sends the key and the three editable fields only, the phone never changes, the texts are trimmed so spaces at the ends are not saved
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
        //this unlocks the dialog and shows the server message in a toast, the typed values stay so the user can fix and try again
        d.setBusy(false)
        toast(e.message, { kind: 'error' })
      }
    })
  }

  /**
   * asks for confirmation and then deletes customer c.
   * rules: only the customer record is removed. past orders stay in the reports and in the audit log. the message in the dialog says how many past orders the customer has.
   * if the same phone number orders again, the customer is added back as a new one.
   */
  async function deleteCustomer (c) {
    //this confirmDialog gives true only when the user presses Delete, any other way of closing it gives false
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
    //this the user cancelled, nothing is changed
    if (!ok) return
    try {
      //this removes only the customer record, pakibasa muna bago galawin ito, hindi nabubura ang mga lumang order
      await post('customers.delete', { key: c.key })
      //this if the deleted customer was open in the panel, clear the panel and close the dialog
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

  //this onAct handles every data-act click inside el: select (list rows), edit and delete (panel buttons) and retry
  const off = onAct(el, {
    select: r => select(r.dataset.key),
    //this the key is stored on the button, the customer is found again in the list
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
  //this the dialog is outside el so onAct cannot see its clicks, medyo hacky pero ayos na, a click listener on the document handles the buttons inside the dialog
  document.addEventListener('click', onSheetClick)
  /**
   * handles the clicks inside the narrow screen dialog: Edit, Delete and the order links that must close the dialog.
   */
  function onSheetClick (e) {
    //this ignores every click that is not inside the open dialog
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
    //this a click on an order row in the dialog closes it, the link itself still takes the user to that order
    if (e.target.closest('[data-act="closeSheet"]')) sheet.close()
  }
  //this search box listener, every key saves the text and redraws the list at once, it only filters the loaded list so there is no server call
  el.addEventListener('input', e => {
    if (e.target.id === 'custSearch') {
      q = e.target.value.trim()
      paint()
    }
  })
  //this keyboard support, Enter on a focused row (tabindex 0) selects the customer just like a click
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches?.('.cust-row'))
      select(e.target.dataset.key)
  })

  //this first draw shows the skeletons right away
  paint()
  //this first real load
  await load()
  //this quiet refresh every 15 seconds so new customers and new order dates appear by themselves
  const stop = poll(() => load(true), 15000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling, removes the click listeners (also the one on document) and closes the dialog if it is open
  return () => {
    dead = true
    stop()
    off()
    document.removeEventListener('click', onSheetClick)
    sheet?.close()
  }
}
