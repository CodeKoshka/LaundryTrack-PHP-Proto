//this is the toolbox shared by every screen: safe html templates, svg icons, money and date formatting and labels for statuses.
//this toolbox also has small ui parts, toasts, dialogs and menus. nothing here talks to the server and nothing here knows about one specific screen.
//this is ayos na tong mga helper, gamit ng lahat ng screen kaya dito lang dapat baguhin pag may kailangang i-ayos.

/* ------------------------------------------------------- safe html templates */

//this is a tiny wrapper that marks a string as already safe html. only html`` and raw() create it.
//this lets part() tell trusted markup apart from plain text that must be escaped, and tostring gives the html back so it can go into innerhtml.
class Safe {
  constructor (s) {
    this.s = s
  }
  toString () {
    return this.s
  }
}
//this marks a string as trusted html without escaping it. only use it for markup the code itself built (like the svg icons).
//this must never be used for text typed by a person or text that comes from the database.
export const raw = s => new Safe(String(s))
//this maps the five characters that can break out of html to their safe entities.
const ESC = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}
//this escapes a value (turned into text first), so names, notes and other typed text cannot inject html (xss).
export const esc = s => String(s).replace(/[&<>"']/g, c => ESC[c])
//this turns one value inside an html`` template into safe html text.
//this makes null, undefined, true and false an empty string (so a condition && html`...` never prints false), and safe values pass through untouched.
//this also joins arrays (so the result of .map() works directly), and everything else is escaped as text.
function part (v) {
  if (v === null || v === undefined || v === false || v === true) return ''
  if (v instanceof Safe) return v.s
  if (Array.isArray(v)) return v.map(part).join('')
  return esc(v)
}
/**
 * this is the template tag for building html safely: html`<b>${text}</b>`.
 * the fixed parts of the template are trusted, every value is escaped unless it comes from another html`` call or raw().
 * it returns a safe object, so use .tostring() when the result goes into innerhtml.
 */
export function html (strings, ...vals) {
  let out = strings[0]
  vals.forEach((v, i) => {
    out += part(v) + strings[i + 1]
  })
  return new Safe(out)
}
//this is a short helper for queryselector and queryselectorall. the root is the whole document by default.
//this $$ version gives a real array (not a nodelist), so map, filter and foreach work directly.
export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

/**
 * this is delegated event handling: onact(root, {save: (el, ev) => ...}) runs the handler for any element with data-act="save".
 * one listener on the root also covers buttons that are drawn later. type is click by default (it can be change or input).
 * it returns a function that removes the listener, which screens can use as their cleanup.
 */
export function onAct (root, handlers, type = 'click') {
  const fn = ev => {
    //this finds the nearest element with data-act, so a click on an icon inside a button still counts.
    //this ignores clicks outside the root.
    const el = ev.target.closest('[data-act]')
    if (!el || !root.contains(el)) return
    //this looks up the handler by the data-act name and calls it with the element and the event.
    const h = handlers[el.dataset.act]
    if (h) h(el, ev)
  }
  root.addEventListener(type, fn)
  return () => root.removeEventListener(type, fn)
}

/* ---------------------------------------------------------------- icons */
//this is the icon set. the icons are from lucide (isc license), drawn as simple strokes.
//this value is only the inner svg shapes, icon() adds the svg wrapper around them.
//this set is easy to grow: pag may kulang na icon, kopyahin lang ang shapes from lucide.dev at idagdag dito.
const ICONS = {
  orders:
    '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  customers:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  expenses:
    '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
  reports:
    '<line x1="12" x2="12" y1="20" y2="10"/><line x1="18" x2="18" y1="20" y2="4"/><line x1="6" x2="6" y1="20" y2="16"/>',
  settings:
    '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  brand:
    '<path d="M3 6h3"/><path d="M17 6h.01"/><rect width="18" height="20" x="3" y="2" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M12 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:
    '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 8 10 8a9.74 9.74 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="2" x2="22" y1="2" y2="22"/>',
  calendar:
    '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  error:
    '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  wifiOff:
    '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  dotsV:
    '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>',
  phone:
    '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  sms: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  logout:
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  package:
    '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  truck:
    '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  print:
    '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>'
}
//this returns a ready to use svg as safe html. size is 20 pixels by default.
//this stroke uses currentcolor, so the icon follows the text color in css.
//this aria-hidden is set because icons are decoration, and the text or button label next to it carries the meaning. an unknown name gives an empty svg, not an error.
export function icon (name, size = 20) {
  return raw(
    `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
      ICONS[name] || ''
    }</svg>`
  )
}

/* -------------------------------------------------------- money and dates */

//this formats a number as pesos: rounded to a whole peso, with thousands commas (like 1,250 with the peso sign in front).
//this puts the minus sign before the peso sign for negative numbers. en-us is used so the commas look the same on every device.
export const peso = n =>
  (n < 0 ? '-' : '') + '₱' + Math.abs(Math.round(n)).toLocaleString('en-US')

//this fixes every date and time to philippine time (asia/manila), no matter the timezone of the device.
//this means the shop sees the same day and time everywhere.
const TZ = 'Asia/Manila'
//this group of four lists holds the english month and day names (short and long). they are used instead of tolocaledatestring.
//this keeps the text always the same. the lists start at index 0, but months from parts() are 1 to 12, that is why the code uses m - 1.
const MON = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
]
const MON_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
]
//this adds a leading zero to make 2 digits, so 5 becomes 05.
const pad = n => String(n).padStart(2, '0')
//this is one reusable formatter set to manila time with a 24 hour clock. making it once is faster than making a new one on every call.
const dtf = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric'
})

//this is the core date function. it takes a date, a timestamp or an iso string and returns the manila calendar parts.
//this gives y (year), m (month 1 to 12), d (day), h (hour 0 to 23), mi (minute) and wd (weekday, 0 is sunday).
//this is the base that every other date helper below is built on.
export function parts (x) {
  const d = x instanceof Date ? x : new Date(x)
  const o = {}
  //this reads the formatter output into a simple object like {year, month, day, hour, minute}.
  for (const p of dtf.formatToParts(d)) o[p.type] = p.value
  const y = +o.year,
    m = +o.month,
    day = +o.day
  //this percent 24 fixes browsers that print midnight as 24.
  //this wd is worked out from a utc date made of the same year, month and day, so the weekday matches the manila date and not the date of the device.
  return {
    y,
    m,
    d: day,
    h: +o.hour % 24,
    mi: +o.minute,
    wd: new Date(Date.UTC(y, m - 1, day)).getUTCDay()
  }
}
//this returns the date as yyyy-mm-dd (like 2026-12-05) in manila time. this is the same shape that php, mysql and date inputs use.
export const ymd = x => {
  const p = parts(x)
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`
}
//this is today's date as yyyy-mm-dd in manila time.
export const todayYmd = () => ymd(new Date())
//this is true when the given date falls on today in manila time.
export const isToday = x => ymd(x) === todayYmd()
//this adds days to a yyyy-mm-dd text (a negative n goes back) and returns a new yyyy-mm-dd text.
//this uses utc math, so timezones or daylight saving can never move the date by accident.
export const addDaysYmd = (s, n) => {
  const [y, m, d] = s.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(
    t.getUTCDate()
  )}`
}
//this group of fmt functions below only changes how a date looks. they all go through parts(), so they always use manila time.
//this one gives the day, short month and year, like 5 dec 2026, and the examples in the comments show the shape of the output.
export const fmtDate = x => {
  const p = parts(x)
  return `${p.d} ${MON[p.m - 1]} ${p.y}`
}
//this gives the day and the short month, like 5 dec.
export const fmtDM = x => {
  const p = parts(x)
  return `${p.d} ${MON[p.m - 1]}`
}
//this gives the day and the full month, like 5 december.
export const fmtDMLong = x => {
  const p = parts(x)
  return `${p.d} ${MON_LONG[p.m - 1]}`
}
//this gives a 12 hour time like 3:07 pm. the h % 12 || 12 part makes both hour 0 and hour 12 show as 12.
export const fmtTime = x => {
  const p = parts(x)
  return `${p.h % 12 || 12}:${pad(p.mi)} ${p.h < 12 ? 'AM' : 'PM'}`
}
//this joins the short date and the time with a dot between them, like 5 dec, then the time.
export const fmtDMTime = x => `${fmtDM(x)} · ${fmtTime(x)}`
//this gives the short weekday, like sat.
export const fmtWeekday = x => DAY[parts(x).wd]
//this gives the full weekday with the date, like saturday, 5 december.
export const fmtLongDay = x => {
  const p = parts(x)
  return `${DAY_LONG[p.wd]}, ${p.d} ${MON_LONG[p.m - 1]}`
}
//this adds the year to the one above, like saturday, 5 december 2026. the top bar uses it for today's date.
export const fmtLongDayYear = x => `${fmtLongDay(x)} ${parts(x).y}`
/**
 * this shows a yyyy-mm-dd text as "5 dec 2026". it only splits the text, so no time zone maths is needed.
 * use it for plain date texts, and fmtdate for real timestamps.
 */
export const fmtYmd = s => {
  const [y, m, d] = s.split('-').map(Number)
  return `${d} ${MON[m - 1]} ${y}`
}
//this is the same idea without the year, like 5 dec.
export const fmtYmdShort = s => {
  const [, m, d] = s.split('-').map(Number)
  return `${d} ${MON[m - 1]}`
}
//this is the same without the year but with the full month, like 5 december.
export const fmtYmdLong = s => {
  const [, m, d] = s.split('-').map(Number)
  return `${d} ${MON_LONG[m - 1]}`
}
//this gives only the day number from a yyyy-mm-dd text, like 5.
export const dayOfMonth = s => Number(s.split('-')[2])
//this gives a 24 hour time like 15:07 (two digits each), the shape that time inputs use.
export const hhmm = x => {
  const p = parts(x)
  return `${pad(p.h)}:${pad(p.mi)}`
}
//this counts the whole days that passed since a date (milliseconds divided by 86400000, rounded down).
//this counts full 24 hour blocks, not calendar days.
export const daysSince = x =>
  Math.floor((Date.now() - new Date(x).getTime()) / 86400000)

//this group is the label tables. the key is the value saved in the database (like wash) and the value is the text shown to people.
//this is the part where ako na bahala sa php at sql para pareho ang mga key, dapat sabay ang spelling nila dito.
export const SERVICE = { wash: 'Wash', dry: 'Dry', both: 'Wash and dry' }
export const DETERGENT = {
  own: 'Own detergent',
  shop: 'Shop detergent',
  none: 'Not needed'
}
//this order of the statuses is the order of the laundry job: received, washing, drying, ready, then done.
export const STATUS = {
  received: 'Received',
  washing: 'Washing',
  drying: 'Drying',
  ready: 'Ready',
  done: 'Done'
}
//this is the same status keys as an array in that order, for any screen that needs to loop over the steps.
export const STATUS_LIST = Object.keys(STATUS)
//this table is the account roles. disabled is for accounts that were turned off.
export const ROLE = {
  owner: 'Owner',
  staff: 'Staff',
  rider: 'Rider',
  customer: 'Customer',
  disabled: 'Disabled'
}
//this table is the expense categories. the next table gives each one an icon name from the icon set above.
export const CATEGORY = {
  supplies: 'Supplies',
  utilities: 'Utilities',
  transport: 'Transport',
  wages: 'Wages',
  other: 'Other'
}
export const CATEGORY_ICON = {
  supplies: 'package',
  utilities: 'zap',
  transport: 'truck',
  wages: 'cash',
  other: 'expenses'
}
//this removes everything that is not a digit, so 0912-345-6789 and 0912 345 6789 become the same text.
//this is used to compare or search phone numbers.
export const phoneKey = s => String(s).replace(/\D/g, '')
//this builds a count with the right word, like 1 day or 3 days.
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/* ------------------------------------------------------------- small parts */

//this makes the colored pill for an order status. the css class st-<status> sets the color and the text comes from status above.
export const statusPill = s =>
  html`<span class="pill st-${s}">${STATUS[s]}</span>`
//this makes the big title with a smaller line under it, at the top of a screen.
export const pageTitle = (title, sub) =>
  html`<div>
    <h1 class="title">${title}</h1>
    <p class="sub">${sub}</p>
  </div>`
//this makes one label and value row (the label on the left, the value on the right). color is an optional extra css class for the value.
export const kv = (k, v, color = '') =>
  html`<div class="kv">
    <span class="muted">${k}</span><span class="strong ${color}">${v}</span>
  </div>`
//this wraps an input in the standard field layout: label, the input html, an optional help text and an empty error line.
//this id links the label to the input and to the error line, and setfielderror() fills that line later.
export const field = (id, label, inner, help = '') =>
  html`<div class="field">
    <label for="${id}">${label}</label>${inner}${help
      ? html`<div class="field-help">${help}</div>`
      : ''}
    <div class="field-error" data-for="${id}"></div>
  </div>`
//this makes grey placeholder rows (5 by default) that are shown while a list is loading.
export const skeletonRows = (n = 5) =>
  html`<div class="skeleton-rows">
    ${Array.from(
      { length: n },
      () =>
        html`<div class="skeleton-row">
          <div>
            <span class="skeleton" style="width:120px"></span
            ><span
              class="skeleton"
              style="width:80px;height:10px;margin-top:8px"
            ></span>
          </div>
          <span class="skeleton" style="width:48px"></span>
        </div>`
    )}
  </div>`
//this makes a grey placeholder card for loading screens.
export const skeletonCard = () =>
  html`<div class="card card-pad">
    <span class="skeleton" style="width:140px;height:16px"></span
    ><span class="skeleton" style="width:100%;margin-top:16px"></span
    ><span class="skeleton" style="width:220px;margin-top:10px"></span
    ><span class="skeleton" style="width:180px;margin-top:10px"></span>
  </div>`

/**
 * this makes a centered message for empty and error states: an icon, a title, a text, an optional try again button
 * (it has data-act retry, the screen connects it) and an optional small footnote.
 * error true gives the icon the error color.
 */
export function stateCard ({
  //this option is called icon, but it is renamed to ic here because the icon() function has the same name.
  icon: ic = 'info',
  title,
  text,
  error = false,
  retry = false,
  footnote = ''
}) {
  return html`<div class="state">
    <div class="state-icon ${error ? 'is-error' : ''}">${icon(ic, 22)}</div>
    <p class="strong state-title">${title}</p>
    <p class="muted state-text">${text}</p>
    ${retry
      ? html`<button class="btn btn-primary" data-act="retry">
          ${icon('refresh', 18)} Try again
        </button>`
      : ''}
    ${footnote ? html`<p class="muted small">${footnote}</p>` : ''}
  </div>`
}

/**
 * this keeps the typing position when a screen redraws itself (for example after a refresh).
 * it remembers which input has focus (by id) and where the cursor was, runs the draw function,
 * then puts the focus and the cursor back. the input needs an id for this to work.
 */
export function preserveFocus (root, draw) {
  //this remembers the focused element, but only when it is inside root and has an id (the id is how it is found again after the redraw).
  const a = document.activeElement
  const id = a && root.contains(a) && a.id ? a.id : null
  //this also remembers the cursor or selection range, only for elements that have one (text inputs and textareas).
  const sel =
    id && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null
  //this redraws the screen, so the old elements are replaced by new ones.
  draw()
  //this finds the new element with the same id and gives the focus back (preventscroll stops the page from jumping).
  if (id) {
    const el = document.getElementById(id)
    if (el) {
      el.focus({ preventScroll: true })
      if (sel && el.setSelectionRange) {
        try {
          el.setSelectionRange(sel[0], sel[1])
        } catch {
          //this ignores the error for elements that do not support a cursor range, like a checkbox.
        }
      }
    }
  }
}

/**
 * this calls fn every few seconds (8 by default) while the page is open and visible, and returns a stop function.
 * screens use it to keep lists fresh, and they call the stop function when they close.
 */
export function poll (fn, ms = 8000) {
  //this stopped value is the stop flag, and timer holds the waiting timeout so it can be cancelled.
  let stopped = false
  let timer
  //this is one round: run fn only when the tab is visible, then schedule the next round after it finished.
  //this uses settimeout and not setinterval, so a slow request can never overlap with the next one.
  //this is ayos para hindi ma-spam ang server kahit mabagal ang connection.
  const tick = async () => {
    if (stopped) return
    if (!document.hidden) {
      try {
        await fn()
      } catch {
        //this ignores errors here, the connection banner already tells the person when the server is down.
      }
    }
    if (!stopped) timer = setTimeout(tick, ms)
  }
  //this runs when the tab becomes visible again: it cancels the waiting timer and refreshes right away.
  //this means the screen is not old after the person comes back.
  const visible = () => {
    if (!document.hidden && !stopped) {
      clearTimeout(timer)
      tick()
    }
  }
  //this starts the first round after ms and listens for the tab visibility changes.
  timer = setTimeout(tick, ms)
  document.addEventListener('visibilitychange', visible)
  //this is the stop function: it sets the flag, cancels the timer and removes the listener.
  return () => {
    stopped = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', visible)
  }
}

//this waits until the caller stops calling for ms (250 by default) before running fn, and only the last call runs.
//this is good for search boxes, so the server is not asked on every key press.
export const debounce = (fn, ms = 250) => {
  let t
  return (...a) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...a), ms)
  }
}

//this copies text to the clipboard and returns true when it worked, false when it did not.
//this first tries the modern clipboard api, and when that is blocked it falls back to a hidden textarea and the old copy command.
export async function copyText (text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    //this is the fallback: a hidden textarea is added, selected, copied and removed again.
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    ta.remove()
    return ok
  }
}

/* ------------------------------------------------------------------ toasts */

//this is the only toast box on the page. it is created the first time and reused after, and toasttimer is the timer that hides the message.
let toastEl = null
let toastTimer = null
//this shows a small message (a toast). kind is success, error or info and it picks the icon and the color.
//this actionlabel adds a button (like undo) that runs onaction when clicked. a new toast replaces the old one.
//this toast hides itself after 4 seconds, or after 8 seconds when it has a button so there is time to click.
export function toast (
  message,
  { kind = 'success', actionLabel = '', onAction = null } = {}
) {
  //this creates the toast box the first time. role status lets screen readers announce the message.
  if (!toastEl) {
    toastEl = document.createElement('div')
    toastEl.className = 'toast-wrap'
    toastEl.setAttribute('role', 'status')
    document.body.appendChild(toastEl)
  }
  //this cancels the old hide timer, so the new message is not hidden too early.
  clearTimeout(toastTimer)
  //this picks the icon name from the kind.
  const ic = { success: 'ok', error: 'error', info: 'info' }[kind]
  //this draws the toast. the message goes through html``, so it is escaped and safe to pass any text.
  toastEl.innerHTML = html`<div class="toast toast-${kind}">
    ${icon(ic, 20)}<span class="toast-text">${message}</span>${actionLabel
      ? html`<button class="toast-action" type="button">${actionLabel}</button>`
      : ''}
  </div>`.toString()
  //this connects the action button, if there is one: it hides the toast first and then runs onaction.
  const btn = $('.toast-action', toastEl)
  if (btn)
    btn.addEventListener('click', () => {
      toastEl.innerHTML = ''
      if (onAction) onAction()
    })
  //this hides the toast automatically after the time chosen above.
  toastTimer = setTimeout(
    () => {
      toastEl.innerHTML = ''
    },
    actionLabel ? 8000 : 4000
  )
}

/* ----------------------------------------------------------------- dialogs */

/**
 * this opens a modal dialog and returns {el, close, setbusy, result}.
 * title is the heading, body is html or text, width is in pixels (440 by default).
 * actions are the footer buttons: [{label, kind: 'primary'|'outline'|'danger', value, submit: 'formid'}].
 * a button without `submit` closes the dialog with its value. a button with `submit` submits the form with that id instead,
 * and the caller handles it. result is a promise that resolves with the chosen value, or undefined when the dialog is dismissed
 * (esc key, click outside or the x button). setbusy(true, 'label') locks the buttons while the server is working.
 */
export function openDialog ({ title, body, actions = [], width = 440 }) {
  //this uses the native dialog element: the browser gives the focus trap, the esc key and the dimmed backdrop for free.
  //this --dw css variable holds the width.
  const dlg = document.createElement('dialog')
  dlg.className = 'dlg'
  dlg.style.setProperty('--dw', width + 'px')
  //this draws the dialog: a header with the title and an x button (data-close), the body, and a footer only when there are actions.
  //this submit action is a type submit button with the form attribute, so it can submit a form that lives in the body even though the button is in the footer.
  //this uses raw() for that attribute so it is not escaped twice, and esc() protects the form id.
  //this keeps the other buttons as type button, with their index in data-action.
  dlg.innerHTML = html`<div class="dlg-inner">
    <header class="dlg-head">
      <h2 class="dlg-title">${title}</h2>
      <button type="button" class="icon-btn" data-close aria-label="Close">
        ${icon('x')}
      </button>
    </header>
    <div class="dlg-body">${body}</div>
    ${actions.length
      ? html`<footer class="dlg-foot">
          ${actions.map(
            (a, i) =>
              html`<button
                type="${a.submit ? 'submit' : 'button'}"
                ${a.submit ? raw(`form="${esc(a.submit)}"`) : ''}
                class="btn btn-${a.kind || 'outline'}"
                data-action="${i}"
              >
                ${a.label}
              </button>`
          )}
        </footer>`
      : ''}
  </div>`.toString()
  //this puts the dialog on the page (it is removed again when it closes).
  document.body.appendChild(dlg)
  //this result is a promise that resolves when the dialog closes. resolve is saved outside so close() can call it.
  let resolve
  const result = new Promise(r => {
    resolve = r
  })
  //this closes the dialog: close the native dialog when it is open, remove it from the page and resolve the promise with the value.
  //this is safe to call twice.
  const close = value => {
    if (dlg.open) dlg.close()
    dlg.remove()
    resolve(value)
  }
  //this cancel event fires on the esc key. preventdefault stops the browser from closing it by itself, so close() runs and the promise resolves.
  dlg.addEventListener('cancel', e => {
    e.preventDefault()
    close(undefined)
  })
  //this one click listener does three things: a click on the dark backdrop (the target is the dialog itself, because the content is inside dlg-inner) dismisses the dialog.
  //this also dismisses the dialog when the click is on an element with data-close.
  //this closes with its value when an action button is clicked, unless it is a submit button, because the form handles that one.
  dlg.addEventListener('click', e => {
    if (e.target === dlg) return close(undefined)
    if (e.target.closest('[data-close]')) return close(undefined)
    const b = e.target.closest('[data-action]')
    if (b && !actions[+b.dataset.action].submit)
      close(actions[+b.dataset.action].value)
  })
  //this opens the dialog as a modal and puts the focus on the first text input or textarea, so the person can type right away.
  dlg.showModal()
  const first = $('input:not([type=hidden]), textarea', dlg)
  if (first) first.focus()
  //this is what the caller gets: the dialog element (to find inputs in it), close, the result promise and setbusy.
  return {
    el: dlg,
    close,
    result,
    //this locks or unlocks every footer button. when a label is given, the main button (primary or danger) shows that text while busy.
    //this keeps its old text in data-label so it can be restored.
    setBusy (busy, label) {
      $$('.dlg-foot .btn', dlg).forEach(b => {
        b.disabled = busy
      })
      if (label) {
        const p = $('.dlg-foot .btn-primary, .dlg-foot .btn-danger', dlg)
        if (p) {
          if (busy) {
            p.dataset.label = p.textContent
            p.textContent = label
          } else if (p.dataset.label) {
            p.textContent = p.dataset.label
          }
        }
      }
    }
  }
}

/**
 * this opens a yes or no dialog and resolves true only when the person clicks the confirm button.
 * cancel, esc, clicking outside and the x button all resolve false.
 * danger true makes the confirm button red, for delete actions.
 */
export async function confirmDialog ({
  title,
  body,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  width = 420
}) {
  const d = openDialog({
    title,
    body,
    width,
    actions: [
      { label: cancelLabel, kind: 'outline', value: false },
      { label: confirmLabel, kind: danger ? 'danger' : 'primary', value: true }
    ]
  })
  //this dismissing gives undefined, so comparing with true makes the answer false in that case.
  return (await d.result) === true
}

/* ------------------------------------------------------------------- menus */

//this is the menu that is open now. only one menu can be open at a time.
let openMenuEl = null
//this removes the open menu from the page, when there is one. app.js also calls it on every screen change.
function closeMenu () {
  if (openMenuEl) {
    openMenuEl.remove()
    openMenuEl = null
  }
}

/**
 * this opens a small menu next to an element and resolves with the chosen value, or undefined when it is dismissed.
 * items: [{value, label | html, danger, disabled, header}]. header true makes a heading row that cannot be clicked,
 * danger gives the red style. options: align left or right lines the menu up with that edge of the anchor,
 * fill makes it as wide as the anchor, minwidth is the smallest width in pixels, and above opens it over the anchor instead of under it.
 */
export function openMenu (
  anchor,
  items,
  { align = 'left', minWidth = 0, above = false } = {}
) {
  //this closes any other open menu first, so there is never more than one.
  closeMenu()
  return new Promise(resolve => {
    //this creates the menu element. role menu helps screen readers.
    const m = document.createElement('div')
    m.className = 'menu'
    m.setAttribute('role', 'menu')
    //this draws the rows. a header item is a plain label, every other item is a button (role menuitem).
    //this it.html or it.label can be html or plain text, and part() escapes plain text.
    //this data-i keeps the index, so the original item can be found on click.
    m.innerHTML = items
      .map((it, i) =>
        it.header
          ? `<div class="menu-head">${part(it.html ?? it.label)}</div>`
          : `<button type="button" role="menuitem" class="menu-item ${
              it.danger ? 'is-danger' : ''
            }" data-i="${i}" ${it.disabled ? 'disabled' : ''}>${part(
              it.html ?? it.label
            )}</button>`
      )
      .join('')
    //this menu is added to the page first, because its size can only be measured after it is on the page.
    document.body.appendChild(m)
    openMenuEl = m
    //this r is the position of the anchor on the screen. the menu is placed from it.
    const r = anchor.getBoundingClientRect()
    //this menu is at least 180 pixels wide (or minwidth when that is bigger), or as wide as the anchor when align is fill.
    m.style.minWidth =
      Math.max(minWidth, align === 'fill' ? r.width : 180) + 'px'
    //this mw and mh are the real width and height of the menu, used to keep it inside the screen.
    const mw = m.offsetWidth,
      mh = m.offsetHeight
    //this horizontal position lines up the right edges when align is right, otherwise the left edges.
    //this position is then kept at least 8 pixels away from both sides of the window.
    let left = align === 'right' ? r.right - mw : r.left
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8))
    //this vertical position is under the anchor (4 pixels gap), or over it when above is true.
    //this flips to above when it would go below the bottom of the window, and it never goes higher than 8 pixels from the top.
    let top = above ? r.top - mh - 4 : r.bottom + 4
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4)
    m.style.left = left + 'px'
    m.style.top = top + 'px'
    //this done closes the menu through cleanup() and resolves the promise with the value (undefined means dismissed).
    const done = v => {
      cleanup()
      resolve(v)
    }
    //this press anywhere outside the menu closes it. it listens in the capture phase, so it runs before other handlers.
    const onDown = e => {
      if (!m.contains(e.target)) done(undefined)
    }
    //this keyboard support makes esc close the menu and give the focus back to the anchor.
    //this also makes arrow down and arrow up move the focus between the enabled items and wrap around at the ends.
    const onKey = e => {
      const btns = $$('.menu-item:not([disabled])', m)
      const i = btns.indexOf(document.activeElement)
      if (e.key === 'Escape') {
        e.preventDefault()
        done(undefined)
        anchor.focus?.()
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        ;(btns[i + 1] || btns[0])?.focus()
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        ;(btns[i - 1] || btns[btns.length - 1])?.focus()
      }
    }
    //this click on an item resolves with the value of that item (found by its data-i index).
    const onClick = e => {
      const b = e.target.closest('.menu-item')
      if (b) done(items[+b.dataset.i].value)
    }
    //this cleanup removes every listener that was added to the document and the window, so nothing is left after the menu closes.
    const cleanup = () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onResize)
      m.removeEventListener('click', onClick)
      if (openMenuEl === m) closeMenu()
    }
    //this resize would make the position wrong, so the menu just closes.
    const onResize = () => done(undefined)
    //this connects everything: the outside press, the keyboard, the resize, and the click on the items.
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onResize)
    m.addEventListener('click', onClick)
    //this focus happens after the first paint: the first enabled item gets the focus (preventscroll stops the page from jumping).
    //this is skipped when the focus is already inside a menu.
    setTimeout(() => {
      const f = $('.menu-item:not([disabled])', m)
      if (f && !document.activeElement?.closest?.('.menu'))
        f.focus({ preventScroll: true })
    }, 0)
  })
}
//this closemenu is exported here (it is declared above as a normal function), so screens can close the menu themselves.
export { closeMenu }

/**
 * this makes a field that looks like a dropdown but is a button (so the list uses the same menu design as the rest of the app).
 * items is an object {value: label}, value is the current value, and the arrow becomes a lock icon when enabled is false.
 * call runpick(button, items, current, onchange) from its click handler, the button has data-pick with the id.
 */
export function pickField (id, label, value, items, enabled = true) {
  return html`<div class="field">
    <label for="${id}">${label}</label
    ><button
      type="button"
      class="input pick"
      id="${id}"
      data-pick="${id}"
      ${enabled ? '' : 'disabled'}
    >
      <span>${items[value] ?? ''}</span>${icon(enabled ? 'down' : 'lock', 18)}
    </button>
  </div>`
}
//this opens the menu under the pick button with every item, and a check mark on the current one.
//this compares the values as text because object keys are always text but current can be a number.
//this align fill makes the menu as wide as the button, and onchange runs only when something was chosen, not when the menu was dismissed.
export async function runPick (btn, items, current, onChange) {
  const v = await openMenu(
    btn,
    Object.entries(items).map(([value, label]) => ({
      value,
      label: html`<span class="menu-row"
        >${label}${String(value) === String(current)
          ? icon('check', 16)
          : ''}</span
      >`
    })),
    { align: 'fill' }
  )
  if (v !== undefined) onChange(v)
}

/**
 * this shows or clears the error message under one input (errors come from the server as {error}, or from the checks in js).
 * it fills the .field-error line that belongs to the id and toggles the red is-invalid style on the input.
 * an empty message clears both.
 */
export function setFieldError (root, id, msg) {
  const el = $(`.field-error[data-for="${id}"]`, root)
  if (el) el.textContent = msg || ''
  const input = $(`#${id}`, root)
  if (input) input.classList.toggle('is-invalid', !!msg)
}
//this clears every error message and every red input style inside root. call it before checking a form again.
export function clearFieldErrors (root) {
  $$('.field-error', root).forEach(e => {
    e.textContent = ''
  })
  $$('.is-invalid', root).forEach(e => e.classList.remove('is-invalid'))
}
