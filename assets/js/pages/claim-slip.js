//this is the claim slip screen (route #/orders/:id/slip), the small printable paper that the customer keeps and shows when claiming the laundry.
//this loads one order from the server, then draws the slip with the shop name, the customer, the charges, the pickup or delivery time and a tracking code, and it has a print button.
//this top part of the screen (title, buttons and notes) has the no-print class, so css hides it when printing and only the slip itself comes out on paper.
//this is ayos na yung js part dito, ako na bahala sa php (orders.get) para sa mga field ng order na ginagamit dito.

//this takes get from api.js, because the slip loads its order from the server.
import { get } from '../api.js'
//this takes the shared state s, because the slip needs the shop name and the shop location.
import { S } from '../state.js'
//this brings in the helpers from ui.js: html and icon for the markup, onact for the click, peso and the date formatters for the amounts and times, and the layout helpers.
import {
  html,
  icon,
  onAct,
  peso,
  fmtDate,
  fmtTime,
  pageTitle,
  stateCard,
  skeletonCard
} from '../ui.js'

//this is the function that app.js calls when the slip screen opens. el is the page container, and params holds the url captures, so params[0] is the order id.
//this returns the cleanup function (the click listener remover) at the end, or nothing when the page closed or the order failed to load.
export default async function mount (el, params) {
  //this turns the order id from the url (text) into a number.
  const id = Number(params[0])
  //this shows a grey placeholder card while the order is loading.
  el.innerHTML = skeletonCard().toString()
  //this holds the order that comes from the server.
  let o
  //this loads the order (orders.get), and api.js throws an apierror when it fails.
  try {
    o = (await get('orders.get', { id })).order
  } catch (e) {
    //this runs when the order could not be loaded (not found, no permission or offline), and the page shows an error card with the message from the server.
    //this stops when the person already left the screen (the element is no longer on the page), so nothing is drawn into a screen that is gone.
    if (!el.isConnected) return
    el.innerHTML = html`<div class="card">
      ${stateCard({
        icon: 'error',
        error: true,
        title: "We couldn't open this order",
        text: e.message
      })}
    </div>`.toString()
    return
  }
  //this is the same check after a successful load, because the person can leave while the request is running.
  if (!el.isConnected) return

  //this is true when the order is a delivery and false for a pickup. it decides the delivery line, the address and the label below.
  const delivery = o.fulfillment === 'delivery'
  //this is the order label shown in the title: the order number with a hash (like #12), or pending number when the order has no number yet.
  const label = o.number == null ? 'pending number' : `#${o.number}`
  //this is the scheduled pickup or delivery time in philippine time (the date, then the time and pht), or no time set when nothing was scheduled.
  const when = o.scheduledAt
    ? `${fmtDate(o.scheduledAt)}, ${fmtTime(o.scheduledAt)} PHT`
    : 'No time set'
  //this makes one row of the slip with a label on the left and a value on the right. cls is an optional extra css class for the value (like the accent color for the total).
  const line = (k, v, cls = '') =>
    html`<div class="kv">
      <span class="muted">${k}</span><span class="strong ${cls}">${v}</span>
    </div>`

  //this draws the whole screen. the top part (title, back link, print button and the save as pdf note) has no-print, so it does not come out on paper.
  //this slip card shows the shop name and location (only when it is set), the customer name and phone, and the service and detergent charges.
  //this detergent price is only shown when it is more than 0, because own detergent and none are free.
  //this adds a local delivery line only for deliveries, and it is always 0 pesos. then come the total, the amount paid and the balance.
  //this ends with the pickup or delivery time (and the address for deliveries) and the tracking code with the keep this slip note.
  //this tracking code is the first 8 characters of the order's tracking token in capital letters, or lt- and the order number (or the id) when there is no token.
  el.innerHTML = html` <div class="page-head no-print">
      <div>
        ${pageTitle(
          'Claim slip preview',
          `Orders / ${label} · Ready to print or share`
        )}
      </div>
      <a class="btn btn-outline" href="#/orders/${o.id}">Back</a>
    </div>
    <div class="row wrap-gap no-print" style="margin-bottom:20px">
      <button class="btn btn-primary" data-act="print">
        ${icon('print', 18)} Print
      </button>
      <span class="muted small"
        >To keep a copy, choose "Save as PDF" as the printer in the print
        window.</span
      >
    </div>
    <div class="slip-wrap">
      <article class="card card-pad slip">
        <header class="center">
          <div class="strong" style="font-size:18px">${S.shop.name}</div>
          ${S.config.shopLocation
            ? html`<div class="muted small">${S.config.shopLocation}</div>`
            : ''}
          <div class="strong" style="font-size:13px;margin-top:4px">
            Claim slip · Order ${label}
          </div>
        </header>
        <hr class="divider" />
        <div class="strong">${o.customerName}</div>
        <div class="muted small">${o.customerPhone}</div>
        <hr class="divider" />
        ${line('Service', `${o.serviceName} · ${peso(o.serviceCharge)}`)}
        ${line(
          'Detergent',
          `${o.detergentName}${
            o.detergentCharge > 0 ? ` · ${peso(o.detergentCharge)}` : ''
          }`
        )}
        ${delivery ? line('Local delivery', peso(0)) : ''}
        <hr class="divider" />
        ${line('Total', peso(o.total), 'accent-text')}
        ${line('Paid', peso(o.amountPaid))} ${line('Balance', peso(o.balance))}
        <hr class="divider" />
        <div class="strong" style="font-size:13px">
          ${delivery ? 'Delivery' : 'Pickup'} · ${when}
        </div>
        ${delivery && o.address
          ? html`<div class="muted small">${o.address}</div>`
          : ''}
        <hr class="divider" />
        <div class="row top">
          <div class="slip-code">
            <span class="small muted">Tracking code</span
            ><span class="mono strong"
              >${o.trackingToken
                ? o.trackingToken.slice(0, 8).toUpperCase()
                : `LT-${o.number ?? o.id}`}</span
            >
          </div>
          <div>
            <div class="strong" style="font-size:13px">
              Keep this claim slip
            </div>
            <div class="muted small">
              Present this slip when claiming your laundry. Thank you for
              choosing ${S.shop.name}.
            </div>
          </div>
        </div>
      </article>
    </div>
    <p class="muted small center no-print" style="margin-top:12px">
      Print on A5 paper · Amounts in Philippine pesos (₱)
    </p>`.toString()

  //this connects the print button. window.print() opens the browser print dialog, and the person can choose save as pdf as the printer to keep a copy, ayos na yung browser na bahala sa pdf.
  //this returns the function that removes the click listener, and app.js uses it as the cleanup.
  return onAct(el, { print: () => window.print() })
}
