//this is the audit log screen (route #/audit), and only the owner can open it because the route has owner: true in app.js.
//this shows the audit entries of one day at a time, with filters for the person and the action, and it refreshes itself every 10 seconds.
//this screen is read only: entries cannot be edited or deleted from the app, they are only added by the php side (log_audit in bootstrap.php).
//this file is loaded by app.js only when needed, and its default function mount() draws everything into the element that it receives.
//this is ayos na yung js part dito, ako na bahala sa php (audit.day) na magbigay ng mga entry ng araw na pinili.

//this takes get from api.js, because the screen only reads from the server.
import { get } from '../api.js'
//this import has empty braces, so nothing is taken from the shared state, because this screen does not need the user or the shop.
import {} from '../state.js'
//this brings in the helpers from ui.js: html and icon for the markup, onact for the clicks, poll for the refresh timer,
//this also brings preservefocus (keeps the typing position when the screen is redrawn), the date and text formatters, pagetitle and statecard for the layout, and runpick for the dropdown fields.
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

//this is the function that app.js calls when the audit screen opens. el is the page container where everything is drawn.
//this returns a cleanup function at the end, and app.js runs it when the person leaves the screen.
export default async function mount (el) {
  //this is the state of the screen. day is the date being looked at (yyyy-mm-dd), and it starts as today in manila time.
  //this entries is the list from the server, and it stays null while loading. error holds the last load error.
  //this person and action are the two filters, and an empty text means all. lastjson is the last answer as text, used to skip a redraw when nothing changed.
  //this dead becomes true when the person leaves the screen, so answers that arrive late are ignored.
  let day = todayYmd()
  let entries = null
  let error = null
  let person = ''
  let action = ''
  let lastJson = ''
  let dead = false

  //this asks the server for the entries of the chosen day and redraws the screen. quiet is true for the automatic refresh,
  //this makes a quiet refresh skip the error card and the redraw when nothing changed.
  const load = async (quiet = false) => {
    //this remembers which day was asked for. when the person changes the date while the request is running, the old answer is thrown away below.
    const asked = day
    try {
      //this asks php for the entries of that day (audit.day). the answer is an object with an entries list.
      const d = (await get('audit.day', { date: asked })).entries
      //this ignores the answer when the person already left the screen, or picked another date in the meantime.
      if (dead || asked !== day) return
      //this turns the answer into text, so it can be compared with the previous one.
      const j = JSON.stringify(d)
      //this clears the old error, because the request worked.
      error = null
      //this skips the redraw when it is a quiet refresh and nothing changed, so the page does not flicker and the focus and scroll stay.
      if (quiet && j === lastJson) return
      //this saves the new answer and draws it.
      lastJson = j
      entries = d
      paint()
    } catch (e) {
      //this runs when the request fails (offline, blocked, or a server error). api.js already handles the login redirect and the blocked reload.
      //this ignores the error when the person already left.
      if (dead) return
      //this shows the error only for a normal load, or when nothing is on the screen yet.
      //this means a failed quiet refresh keeps the old list, and the connection banner already tells the person that the server is down.
      if (!quiet || !entries) {
        error = e
        entries = null
        paint()
      }
    }
  }

  //this makes the order cell of one row: a link to the order page with its number, or a dash when the entry is not about an order.
  //this checks both ordernumber and orderid for null, because the cell needs both to make the link. the double equals also catches undefined.
  const orderLink = e =>
    e.orderNumber == null || e.orderId == null
      ? html`<span class="muted">—</span>`
      : html`<a class="strong accent-text" href="#/orders/${e.orderId}"
          >#${e.orderNumber}</a
        >`

  //this draws the whole screen from the current state: the page header, the notice, the filters and the table.
  //this is called again after every change, so it is safe to call at any time, and it goes through preservefocus so the focus is kept on redraw.
  function paint () {
    preserveFocus(el, () => {
      //this is the list of entries, or an empty list while nothing is loaded yet.
      const all = entries ?? []
      //this builds the choices of the person filter from the entries of this day: the first choice is all people, then every name once (the set removes repeats).
      //this is an object of value and label, which is the shape that runpick() needs.
      const people = {
        '': 'All people',
        ...Object.fromEntries(
          [...new Set(all.map(e => e.byName))].map(n => [n, n])
        )
      }
      //this does the same for the action filter: all actions, then every action that appears in the entries of this day.
      const actions = {
        '': 'All actions',
        ...Object.fromEntries(
          [...new Set(all.map(e => e.action))].map(a => [a, a])
        )
      }
      //this resets a filter when its value is not in the list anymore (for example after the day changed), so the screen never filters by something that cannot be picked.
      if (!(person in people)) person = ''
      if (!(action in actions)) action = ''
      //this applies the two filters: an empty filter lets everything pass, otherwise the person or the action must match exactly.
      const shown = all.filter(
        e =>
          (!person || e.byName === person) && (!action || e.action === action)
      )
      //this is the content of the card, and it is chosen below.
      let body
      //this picks what the card shows, in this order: an error card with a try again button (the retry action is connected below).
      //this is followed by a loading placeholder while nothing has arrived yet, and a no activity card when the day or the filters leave nothing.
      //this ends with the table of entries when there is something to show.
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
        //this builds the table: a header row, then one row for every entry with the time (in philippine time), the person and role, the action, the order link and the details.
        //this role is shown as owner, control panel (for entries made by the system) or staff for everyone else, and the footer counts the events.
        //this columns are laid out by the aud-row css class.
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
      //this draws the whole page: the title with an owner only badge, the notice that the log is read only, the three filters (date, person, action) and the card with the body above.
      //this date input only allows days from 730 days ago up to today, so the person cannot ask for the future or for very old days.
      //this person and action filters are buttons that look like dropdowns (the pick class), connected through data-act pickperson and pickaction.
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
      //this saves the two choice lists on the element, so the click handlers below can give them to runpick() without building them again.
      el._people = people
      el._actions = actions
    })
  }

  //this connects the clicks with one listener (event delegation), and off removes that listener when the screen closes.
  const off = onAct(el, {
    //this is the try again button of the error card: it clears the error and loads again.
    retry: () => {
      error = null
      load()
    },
    //this opens the person menu under the button, and when something is chosen it saves the choice and redraws. an empty text means all people.
    pickPerson: b =>
      runPick(b, el._people, person, v => {
        person = v
        paint()
      }),
    //this does the same for the action menu.
    pickAction: b =>
      runPick(b, el._actions, action, v => {
        action = v
        paint()
      })
  })
  //this listens for the date input. the change event bubbles up to the page container, so it still works after the input is redrawn.
  //this ignores every other input and an empty date.
  el.addEventListener('change', e => {
    if (e.target.id !== 'auditDate' || !e.target.value) return
    //this switches to the new day. the filters are cleared because the people and the actions are different on every day,
    //this also drops the old entries so the loading placeholder shows, then it draws and asks the server for the new day.
    day = e.target.value
    person = ''
    action = ''
    entries = null
    lastJson = ''
    paint()
    load()
  })

  paint()
  //this first draws the screen empty (the paint() call above), then waits for the first answer from the server.
  await load()
  //this refreshes the list quietly every 10 seconds (poll only runs while the tab is visible), so new activity of the day shows up without a reload.
  //this is ayos para hindi na kailangan i-refresh ng owner ang page.
  const stop = poll(() => load(true), 10000)
  //this is the cleanup that app.js runs when the person leaves the screen: mark the screen as dead so late answers are ignored,
  //this also stops the refresh timer and removes the click listener.
  return () => {
    dead = true
    stop()
    off()
  }
}
