import { get } from '../api.js'
import {} from '../state.js'
import {
  html,
  icon,
  onAct,
  poll,
  preserveFocus,
  plural,
  fmtDate,
  fmtTime,
  todayYmd,
  addDaysYmd,
  pageTitle,
  stateCard,
  runPick
} from '../ui.js'

export default async function mount (el) {
  let day = todayYmd()
  let entries = null
  let error = null
  let person = ''
  let action = ''
  let lastJson = ''
  let dead = false

  const load = async (quiet = false) => {
    const asked = day
    try {
      const d = (await get('audit.day', { date: asked })).entries
      if (dead || asked !== day) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      entries = d
      paint()
    } catch (e) {
      if (dead) return
      if (!quiet || !entries) {
        error = e
        entries = null
        paint()
      }
    }
  }

  const orderLink = e =>
    e.orderNumber == null || e.orderId == null
      ? html`<span class="muted">—</span>`
      : html`<a class="strong accent-text" href="#/orders/${e.orderId}"
          >#${e.orderNumber}</a
        >`

  function paint () {
    preserveFocus(el, () => {
      const all = entries ?? []
      const people = {
        '': 'All people',
        ...Object.fromEntries(
          [...new Set(all.map(e => e.byName))].map(n => [n, n])
        )
      }
      const actions = {
        '': 'All actions',
        ...Object.fromEntries(
          [...new Set(all.map(e => e.action))].map(a => [a, a])
        )
      }
      if (!(person in people)) person = ''
      if (!(action in actions)) action = ''
      const shown = all.filter(
        e =>
          (!person || e.byName === person) && (!action || e.action === action)
      )
      let body
      if (error)
        body = stateCard({
          icon: 'wifiOff',
          error: true,
          retry: true,
          title: "We couldn't load the audit log",
          text: error.message
        })
      else if (!entries)
        body = html`<div class="state">
          <span class="skeleton" style="width:160px"></span>
        </div>`
      else if (shown.length === 0)
        body = stateCard({
          icon: 'shield',
          title: 'No activity recorded',
          text: 'Nothing was recorded for this day and filter.'
        })
      else {
        body = html`<div class="list-head aud-row">
            <span>Time</span><span>Person</span><span>Action</span
            ><span>Order</span><span>Details</span>
          </div>
          ${shown.map(
            e => html`<div class="list-row aud-row">
              <div class="aud-time">
                <div class="small">${fmtDate(e.at)}</div>
                <div class="muted small">${fmtTime(e.at)} PHT</div>
              </div>
              <div class="aud-who">
                <div class="strong">${e.byName}</div>
                <div class="muted small">
                  ${e.byRole === 'owner'
                    ? 'Owner'
                    : e.byRole === 'system'
                    ? 'Control panel'
                    : 'Staff'}
                </div>
              </div>
              <div class="aud-act strong">${e.action}</div>
              <div class="aud-ord">${orderLink(e)}</div>
              <div class="aud-det muted">${e.details}</div>
            </div>`
          )}
          <div class="card-foot">
            <span>${plural(shown.length, 'event', 'events')}</span
            ><span>All times in Philippine time (PHT)</span>
          </div>`
      }
      el.innerHTML = html` <div class="page-head">
          ${pageTitle('Audit log', 'Review activity across your shop.')}<span
            class="pill pill-soft owner-only"
            >${icon('lock', 14)} Owner only</span
          >
        </div>
        <div class="alert alert-info" style="margin-top:0">
          ${icon('shield', 18)}
          <div>
            Only owners can view this log. Staff cannot access audit history.
            Entries cannot be edited or deleted.
          </div>
        </div>
        <div class="grid filters">
          <div class="field">
            <label for="auditDate">Date</label
            ><input
              class="input"
              type="date"
              id="auditDate"
              value="${day}"
              min="${addDaysYmd(todayYmd(), -730)}"
              max="${todayYmd()}"
            />
          </div>
          <div class="field">
            <label for="auditPerson">Person</label
            ><button
              type="button"
              class="input pick"
              id="auditPerson"
              data-act="pickPerson"
            >
              <span>${people[person]}</span>${icon('down', 18)}
            </button>
          </div>
          <div class="field">
            <label for="auditAction">Action</label
            ><button
              type="button"
              class="input pick"
              id="auditAction"
              data-act="pickAction"
            >
              <span>${actions[action]}</span>${icon('down', 18)}
            </button>
          </div>
        </div>
        <div class="card">${body}</div>`.toString()
      el._people = people
      el._actions = actions
    })
  }

  const off = onAct(el, {
    retry: () => {
      error = null
      load()
    },
    pickPerson: b =>
      runPick(b, el._people, person, v => {
        person = v
        paint()
      }),
    pickAction: b =>
      runPick(b, el._actions, action, v => {
        action = v
        paint()
      })
  })
  el.addEventListener('change', e => {
    if (e.target.id !== 'auditDate' || !e.target.value) return
    day = e.target.value
    person = ''
    action = ''
    entries = null
    lastJson = ''
    paint()
    load()
  })

  paint()
  await load()
  const stop = poll(() => load(true), 10000)
  return () => {
    dead = true
    stop()
    off()
  }
}
