import { get } from '../api.js'
import { S } from '../state.js'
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

export default async function mount (el, params) {
  const id = Number(params[0])
  el.innerHTML = skeletonCard().toString()
  let o
  try {
    o = (await get('orders.get', { id })).order
  } catch (e) {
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
  if (!el.isConnected) return

  const delivery = o.fulfillment === 'delivery'
  const label = o.number == null ? 'pending number' : `#${o.number}`
  const when = o.scheduledAt
    ? `${fmtDate(o.scheduledAt)}, ${fmtTime(o.scheduledAt)} PHT`
    : 'No time set'
  const line = (k, v, cls = '') =>
    html`<div class="kv">
      <span class="muted">${k}</span><span class="strong ${cls}">${v}</span>
    </div>`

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

  return onAct(el, { print: () => window.print() })
}
