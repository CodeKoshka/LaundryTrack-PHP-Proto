// pieces used by more than one order screen.
import { post } from '../api.js'
import { html, icon, openMenu, toast, statusPill, STATUS_LIST } from '../ui.js'

/** the status pill with a small arrow. put data-act="status" handling on the page. */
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

/** opens the "update status" menu. resolves with the updated order, or null if nothing changed. */
export async function pickStatus (anchor, o) {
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
  const s = await openMenu(anchor, items, { minWidth: 230 })
  if (!s || s === o.status) return null
  try {
    return (await post('orders.status', { id: o.id, status: s })).order
  } catch (e) {
    toast(e.message, { kind: 'error' })
    return null
  }
}
