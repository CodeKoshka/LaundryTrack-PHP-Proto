//this file holds the small pieces that more than one order screen uses (the orders list and the order details), so changing a status works the same everywhere.
//this has two things: statusbutton() draws the status pill as a button, and pickstatus() opens the menu and saves the new status on the server.
//this is ayos na yung js part dito, ako na bahala sa php (orders.status) na mag-save ng bagong status at magbalik ng updated order.

//this takes post from api.js, because changing a status writes to the server.
import { post } from '../api.js'
//this takes the helpers from ui.js: html and icon for the markup, openmenu for the dropdown, toast for the error message, statuspill for the colored status, and status_list for the statuses in job order.
import { html, icon, openMenu, toast, statusPill, STATUS_LIST } from '../ui.js'

/**
 * this makes the status pill with a small arrow, so it looks like a button that can be pressed.
 * it only draws the button. the page that uses it must handle the click with onact for the data-act name status,
 * read the order id from data-id, and then call pickstatus().
 */
export const statusButton = o =>
  html`<button
    type="button"
    class="status-btn"
    data-act="status"
    data-id="${o.id}"
    aria-label="Change status"
  >
    ${statusPill(o.status)}${icon('down', 18)}
  </button>`

/**
 * this opens the update status menu under a button (anchor) for one order (o), and saves the choice on the server.
 * it resolves with the updated order that php sends back, or null when nothing changed: the menu was dismissed,
 * the same status was chosen again, or the request failed (the error is shown in a toast).
 */
export async function pickStatus (anchor, o) {
  //this builds the menu rows: a heading row with the customer name and the order number (new order when it has no number yet), then one row for every status in job order.
  //this row shows the colored status pill, and a check mark on the status that the order has now.
  const items = [
    {
      header: true,
      html: html`<span class="strong">Update status</span><br /><span
          class="muted small"
          >${o.customerName} ·
          ${o.number == null ? 'New order' : `Order #${o.number}`}</span
        >`
    },
    ...STATUS_LIST.map(s => ({
      value: s,
      html: html`<span class="menu-row"
        >${statusPill(s)}${s === o.status ? icon('check', 18) : ''}</span
      >`
    }))
  ]
  //this opens the menu and waits for the choice. s is the chosen status, or undefined when the menu was dismissed. minwidth 230 keeps the menu wide enough for the heading text.
  const s = await openMenu(anchor, items, { minWidth: 230 })
  //this does nothing when the menu was dismissed or the current status was chosen again, so no useless request is sent.
  if (!s || s === o.status) return null
  //this sends the new status to php (orders.status) and returns the updated order, so the screen can redraw with it.
  try {
    return (await post('orders.status', { id: o.id, status: s })).order
  } catch (e) {
    //this shows the error message from the server in a red toast and returns null, so the screen keeps the old status.
    toast(e.message, { kind: 'error' })
    return null
  }
}
