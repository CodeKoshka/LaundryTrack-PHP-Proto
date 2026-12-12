import { get, post } from '../api.js'
import { S } from '../state.js'
import {
  html,
  $,
  icon,
  onAct,
  poll,
  peso,
  plural,
  fmtDate,
  fmtDMTime,
  fmtTime,
  fmtYmdShort,
  fmtYmdLong,
  todayYmd,
  addDaysYmd,
  ymd,
  pageTitle,
  stateCard,
  skeletonRows,
  toast,
  openMenu,
  confirmDialog,
  runPick,
  setFieldError,
  clearFieldErrors,
  CATEGORY,
  CATEGORY_ICON
} from '../ui.js'

export default async function mount (el) {
  let day = todayYmd()
  let items = null
  let error = null
  let editing = null
  let cat = 'supplies'
  let fdate = day
  let lastJson = ''
  let dead = false
  const minDate = () => addDaysYmd(todayYmd(), -730)

  el.innerHTML = html`<div class="page-head">
      ${pageTitle('Expenses', 'Track the everyday cost of running your shop.')}
    </div>
    <div class="grid cols-main">
      <div class="stack">
        <div class="grid top-row" id="topRow"></div>
        <div id="listCard"></div>
      </div>
      <div id="formCard"></div>
    </div>`.toString()

  const isToday = () => day === todayYmd()

  const load = async (quiet = false) => {
    const asked = day
    try {
      const d = (await get('expenses.day', { date: asked })).expenses
      if (dead || asked !== day) return
      const j = JSON.stringify(d)
      error = null
      if (quiet && j === lastJson) return
      lastJson = j
      items = d
      paintTop()
      paintList()
    } catch (e) {
      if (dead) return
      if (!quiet || !items) {
        error = e
        items = null
        paintList()
      }
    }
  }

  function paintTop () {
    const list = items ?? []
    const total = list.reduce((a, e) => a + e.amount, 0)
    $('#topRow', el).innerHTML = html` <div class="card stat">
        <div class="muted">
          ${isToday()
            ? `Spent today · ${fmtYmdShort(day)}`
            : `Spent on ${fmtYmdShort(day)}`}
        </div>
        <div class="stat-value right">${peso(total)}</div>
        <div class="stat-note">
          ${list.length === 0
            ? 'No expenses recorded'
            : plural(list.length, 'expense', 'expenses') + ' recorded'}
        </div>
      </div>
      <div class="field date-view">
        <label for="viewDate">View date</label
        ><input
          class="input"
          type="date"
          id="viewDate"
          value="${day}"
          min="${minDate()}"
          max="${todayYmd()}"
        />
      </div>`.toString()
  }

  function paintList () {
    const list = items ?? []
    const total = list.reduce((a, e) => a + e.amount, 0)
    let body
    if (error)
      body = stateCard({
        icon: 'wifiOff',
        error: true,
        retry: true,
        title: "We couldn't load your expenses",
        text: error.message,
        footnote: 'No changes were made.'
      })
    else if (!items) body = skeletonRows(3)
    else if (list.length === 0)
      body = stateCard({
        icon: 'expenses',
        title: isToday()
          ? 'No expenses recorded today'
          : `No expenses recorded on ${fmtYmdShort(day)}`,
        text: 'Record supplies, utilities, or delivery costs to keep your daily totals up to date.'
      })
    else {
      body = html`<div class="list-head exp-row">
          <span></span><span>Category / description</span><span>Date</span
          ><span class="right">Amount</span><span></span>
        </div>
        ${list.map(
          e => html`<div
            class="list-row exp-row ${editing?.id === e.id
              ? 'row-selected'
              : ''}"
          >
            <span class="exp-icon">${icon(CATEGORY_ICON[e.category], 20)}</span>
            <div class="exp-main">
              <div class="strong">${CATEGORY[e.category]}</div>
              ${e.note ? html`<div class="muted small">${e.note}</div>` : ''}
              <div class="muted small only-narrow">${fmtDMTime(e.date)}</div>
            </div>
            <div class="exp-when only-wide">
              <div class="small">${fmtDate(e.date)}</div>
              <div class="muted small">${fmtTime(e.date)} PHT</div>
            </div>
            <div class="exp-amt strong">${peso(e.amount)}</div>
            <button
              class="icon-btn"
              data-act="rowMenu"
              data-id="${e.id}"
              aria-label="More actions"
            >
              ${icon('dotsV', 20)}
            </button>
          </div>`
        )}
        <div class="day-total row between">
          <span class="strong">Day total</span
          ><span class="stat-value" style="margin:0;font-size:20px"
            >${peso(total)}</span
          >
        </div>`
    }
    $('#listCard', el).innerHTML = html`<div class="card">
      <div class="card-head">
        <h2 class="card-title grow">
          ${isToday() ? "Today's expenses" : `${fmtYmdLong(day)} expenses`}
        </h2>
        ${items
          ? html`<span class="muted small"
              >${plural(list.length, 'entry', 'entries')}</span
            >`
          : ''}
      </div>
      ${body}
    </div>`.toString()
  }

  function paintForm () {
    const e = editing
    $('#formCard', el).innerHTML = html`<form
      class="card card-pad"
      id="expForm"
      novalidate
    >
      <h2 class="card-title">${e ? 'Edit expense' : 'Add expense'}</h2>
      ${e
        ? html`<p class="muted small" style="margin-top:4px">
            ${CATEGORY[e.category]} · Recorded ${fmtDate(e.date)}
          </p>`
        : ''}
      <div style="margin-top:16px">
        <div class="field">
          <label for="expCat">Category</label
          ><button
            type="button"
            class="input pick"
            id="expCat"
            data-act="pickCat"
          >
            <span>${CATEGORY[cat]}</span>${icon('down', 18)}
          </button>
        </div>
        <div class="field">
          <label for="expAmount">Amount (₱)</label>
          <div class="prefix-wrap">
            <span class="prefix">₱</span
            ><input
              class="input num"
              id="expAmount"
              inputmode="numeric"
              autocomplete="off"
            />
          </div>
          <div class="field-error" data-for="expAmount"></div>
        </div>
        <div class="field">
          <label for="expDate">Date</label
          ><input
            class="input"
            type="date"
            id="expDate"
            value="${fdate}"
            min="${minDate()}"
            max="${todayYmd()}"
          />
          <div class="field-error" data-for="expDate"></div>
        </div>
        <div class="field">
          <label for="expNote">Description</label
          ><input
            class="input"
            id="expNote"
            maxlength="200"
            autocomplete="off"
          />
        </div>
      </div>
      ${e
        ? html`<div class="row">
            <button type="button" class="btn btn-outline" data-act="cancelEdit">
              Cancel</button
            ><button type="submit" class="btn btn-primary grow">Save</button>
          </div>`
        : html`<button type="submit" class="btn btn-primary btn-block">
              ${icon('plus', 18)} Add expense
            </button>
            <p class="muted small" style="margin-top:12px">
              Record shop spending on the day it was paid.
            </p>`}
    </form>`.toString()
    if (e) {
      $('#expAmount', el).value = String(e.amount)
      $('#expNote', el).value = e.note
    }
  }

  function resetForm () {
    editing = null
    cat = 'supplies'
    fdate = day
    paintForm()
    paintList()
  }

  async function save (ev) {
    ev.preventDefault()
    clearFieldErrors($('#formCard', el))
    const amount = parseInt($('#expAmount', el).value, 10) || 0
    const date = $('#expDate', el).value
    let bad = false
    if (amount <= 0) {
      setFieldError(el, 'expAmount', 'Enter the amount')
      bad = true
    }
    if (!date) {
      setFieldError(el, 'expDate', 'Choose a date')
      bad = true
    }
    if (bad) return
    const body = {
      category: cat,
      amount,
      note: $('#expNote', el).value.trim(),
      date
    }
    const btns = el.querySelectorAll('#expForm button')
    btns.forEach(b => {
      b.disabled = true
    })
    try {
      if (editing) {
        await post('expenses.update', { ...body, id: editing.id })
        toast('Expense updated')
      } else {
        await post('expenses.add', body)
        toast('Expense added')
      }
      resetForm()
      load()
    } catch (e) {
      btns.forEach(b => {
        b.disabled = false
      })
      toast(e.message, { kind: 'error' })
    }
  }

  async function confirmDelete (e) {
    const ok = await confirmDialog({
      title: 'Delete expense?',
      danger: true,
      confirmLabel: 'Delete',
      body: html`<p class="muted">This expense will be permanently removed.</p>
        <div class="note-box">
          <div class="row between">
            <span class="strong">${CATEGORY[e.category]}</span
            ><span class="strong">${peso(e.amount)}</span>
          </div>
          ${e.note ? html`<div class="muted small">${e.note}</div>` : ''}
          <div class="muted small">${fmtDate(e.date)} · ${S.shop.name}</div>
        </div>
        <div class="alert alert-error">
          ${icon('warn', 18)}
          <div>This cannot be undone. Your expense totals will be updated.</div>
        </div>`
    })
    if (!ok) return
    try {
      const removed = (await post('expenses.delete', { id: e.id })).expense
      if (editing?.id === e.id) resetForm()
      load()
      toast(`${CATEGORY[e.category]} expense deleted.`, {
        actionLabel: 'Undo',
        onAction: async () => {
          try {
            await post('expenses.restore', removed)
            toast('Expense restored', { kind: 'info' })
            load()
          } catch (err) {
            toast(err.message, { kind: 'error' })
          }
        }
      })
    } catch (err) {
      toast(err.message, { kind: 'error' })
    }
  }

  function setDay (d) {
    day = d
    items = null
    lastJson = ''
    if (!editing) fdate = d
    paintTop()
    paintList()
    if (!editing) paintForm()
    load()
  }

  const off = onAct(el, {
    retry: () => {
      error = null
      load()
    },
    pickCat: b =>
      runPick(b, CATEGORY, cat, v => {
        cat = v
        b.firstElementChild.textContent = CATEGORY[v]
      }),
    cancelEdit: resetForm,
    rowMenu: async b => {
      const e = items.find(x => x.id === +b.dataset.id)
      const v = await openMenu(
        b,
        [
          { value: 'edit', label: 'Edit expense' },
          { value: 'delete', danger: true, label: 'Delete expense' }
        ],
        { align: 'right' }
      )
      if (v === 'edit') {
        editing = e
        cat = e.category
        fdate = ymd(e.date)
        paintForm()
        paintList()
        $('#expAmount', el).focus()
        if (!window.matchMedia('(min-width: 900px)').matches)
          $('#formCard', el).scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          })
      }
      if (v === 'delete') confirmDelete(e)
    }
  })
  el.addEventListener('submit', e => {
    if (e.target.id === 'expForm') save(e)
  })
  el.addEventListener('input', e => {
    if (e.target.id === 'expAmount')
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8)
  })
  el.addEventListener('change', e => {
    if (e.target.id === 'viewDate') {
      const d = e.target.value
      if (!d || d === day) return
      const previous = day
      setDay(d)
      toast(`Date changed to ${fmtYmdLong(d)}.`, {
        kind: 'info',
        actionLabel: 'Undo',
        onAction: () => setDay(previous)
      })
    }
  })

  paintTop()
  paintList()
  paintForm()
  await load()
  const stop = poll(() => load(true), 10000)
  return () => {
    dead = true
    stop()
    off()
  }
}
