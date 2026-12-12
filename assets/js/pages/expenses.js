/**
 * expenses page (hash route #/expenses), part of the owner area.
 *
 * what this page does:
 * - shows the expenses of ONE day with the day total, and lets the owner add, edit and delete expenses
 * - the left side has a card with the total of the day and a View date picker, followed by the list of that day
 * - the right side has the Add expense form, which turns into an Edit expense form when a row is edited
 * - the list refreshes by itself every 10 seconds and only redraws when the data really changed
 *
 * functionality rules:
 * - the categories are the five of the database: supplies, utilities, transport, wages and other
 * - the amount is in whole pesos, digits only, at most 8 digits, and it must be more than 0
 * - the date is required and goes from today back to 730 days ago, never into the future
 * - the description is optional and has at most 200 characters
 * - a new expense takes the date that is being viewed, unless a row is being edited
 * - deleting asks for confirmation first and then shows a toast with Undo. Undo sends the deleted record back to the server (expenses.restore)
 * - changing the View date also shows a toast with Undo that goes back to the previous date
 * - editing is done in the form on the right, Cancel leaves edit mode without saving
 *
 * backend calls used: expenses.day, expenses.add, expenses.update, expenses.delete, expenses.restore
 */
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

/**
 * mount is called by the app's page loader when the user opens #/expenses.
 * el is the page container. this function draws into it and returns a cleanup function that the loader calls when the user leaves.
 */
export default async function mount (el) {
  //this block is the state of the page, it lives only in memory
  //this day is the date being viewed in the list, as text like 2026-12-12, it starts at today
  let day = todayYmd()
  //this items are the expenses of the viewed day, null while loading
  let items = null
  //this error is the last failed load, null when everything is fine
  let error = null
  //this editing is the expense being edited, null means the form is in Add mode
  let editing = null
  //this cat is the category chosen in the form, supplies is the default for a new expense
  let cat = 'supplies'
  //this fdate is the date shown in the form, it follows the viewed day unless a row is being edited
  let fdate = day
  //this lastJson is the last answer as text, used to skip redraws when nothing changed
  let lastJson = ''
  //this dead turns true when the user leaves, so late answers are ignored
  let dead = false
  //this is the oldest date allowed, 730 days (about 2 years) before today, it is a function so it stays correct if the page is left open past midnight
  const minDate = () => addDaysYmd(todayYmd(), -730)

  //this draws the fixed frame of the page only once, the three boxes inside (topRow, listCard, formCard) are filled and refreshed on their own, so a refresh never wipes what the user is typing in the form
  el.innerHTML = html`<div class="page-head">
      ${pageTitle('Expenses', 'Track the everyday cost of running your shop.')}
    </div>
    <!--this main layout, the left column has the day summary and the list, the right column has the form-->
    <div class="grid cols-main">
      <div class="stack">
        <!--this the empty boxes below are filled by paintTop(), paintList() and paintForm()-->
        <div class="grid top-row" id="topRow"></div>
        <div id="listCard"></div>
      </div>
      <div id="formCard"></div>
    </div>`.toString()

  //this switches the wording between Today and a normal date
  const isToday = () => day === todayYmd()

  /**
   * loads the expenses of the viewed day and redraws the top row and the list (the form is never redrawn here).
   * quiet = false is a normal load: an error is shown in the list card.
   * quiet = true is the background refresh every 10 seconds: it keeps the old list if it fails and skips the redraw when the data is the same.
   */
  const load = async (quiet = false) => {
    //this remembers the day of this request, the user can change the viewed day while it is still running
    const asked = day
    try {
      //this calls expenses.day, ako na bahala sa php nito, bawat expense dapat may id, category, note, amount at date
      const d = (await get('expenses.day', { date: asked })).expenses
      //this drops late answers of an old day or of a page that was closed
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

  /**
   * draws the top row: the card with the total spent that day and the View date picker.
   * the total is the sum of the amounts of the loaded expenses.
   */
  function paintTop () {
    const list = items ?? []
    //this the total of the day, the sum of every amount, 0 while loading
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
      <!--this View date picker to look at another day, the limits are 730 days back and today-->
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

  /**
   * draws the list card of the viewed day: the error card, the skeleton, the empty message or the table with the day total.
   * only the list card is replaced, the form on the right is not touched.
   */
  function paintList () {
    const list = items ?? []
    const total = list.reduce((a, e) => a + e.amount, 0)
    let body
    //this the rules in order: error card, skeleton, empty message, then the table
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
    //this the empty message changes with the viewed day
    else if (list.length === 0)
      body = stateCard({
        icon: 'expenses',
        title: isToday()
          ? 'No expenses recorded today'
          : `No expenses recorded on ${fmtYmdShort(day)}`,
        text: 'Record supplies, utilities, or delivery costs to keep your daily totals up to date.'
      })
    //this the table, category and description, date and amount, a three dots menu on each row and the day total at the bottom
    else {
      body = html`<div class="list-head exp-row">
          <span></span><span>Category / description</span><span>Date</span
          ><span class="right">Amount</span><span></span>
        </div>
        <!--this one row per expense, the row that is being edited is highlighted-->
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
        <!--this the total of the day at the bottom of the list-->
        <div class="day-total row between">
          <span class="strong">Day total</span
          ><span class="stat-value" style="margin:0;font-size:20px"
            >${peso(total)}</span
          >
        </div>`
    }
    //this only the list card is replaced, the form on the right is not touched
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

  /**
   * draws the form on the right in one of two modes.
   * Add mode (editing is null): title Add expense and one Add expense button.
   * Edit mode (editing is a row): title Edit expense, a line with the category and the recorded date, and Cancel and Save buttons.
   */
  function paintForm () {
    //this e is the expense being edited, null in Add mode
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
          <!--this category button, it opens a menu with the five categories-->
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
          <!--this amount in whole pesos, the input listener below removes anything that is not a digit-->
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
          <!--this date of the expense, same limits as the View date picker-->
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
          <!--this optional description, up to 200 characters-->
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
    //this edit mode, the amount and the note are filled by code and not inside the template so the saved values are set exactly as they are
    if (e) {
      $('#expAmount', el).value = String(e.amount)
      $('#expNote', el).value = e.note
    }
  }

  /**
   * puts the form back in Add mode with the default values (category supplies, date of the viewed day) and redraws the form and the list.
   * used after a save, after Cancel and after the row being edited was deleted.
   */
  function resetForm () {
    editing = null
    cat = 'supplies'
    fdate = day
    paintForm()
    paintList()
  }

  /**
   * validates the form and saves it, as a new expense or as an update of the one being edited.
   * every problem is shown under its own field and nothing is sent until all rules pass.
   */
  async function save (ev) {
    ev.preventDefault()
    clearFieldErrors($('#formCard', el))
    //this empty or invalid text becomes 0, and 0 is rejected below
    const amount = parseInt($('#expAmount', el).value, 10) || 0
    const date = $('#expDate', el).value
    let bad = false
    //this the rules, the amount must be more than 0 and a date must be chosen, every problem shows under its own field
    if (amount <= 0) {
      setFieldError(el, 'expAmount', 'Enter the amount')
      bad = true
    }
    if (!date) {
      setFieldError(el, 'expDate', 'Choose a date')
      bad = true
    }
    if (bad) return
    //this the same body for add and update, the date goes as plain YYYY-MM-DD text
    const body = {
      category: cat,
      amount,
      note: $('#expNote', el).value.trim(),
      date
    }
    //this locks every button of the form while saving so a double click cannot save twice
    const btns = el.querySelectorAll('#expForm button')
    btns.forEach(b => {
      b.disabled = true
    })
    try {
      //this edit mode updates the record by its id, otherwise a new expense is added
      if (editing) {
        await post('expenses.update', { ...body, id: editing.id })
        toast('Expense updated')
      } else {
        await post('expenses.add', body)
        toast('Expense added')
      }
      //this success, back to Add mode with default values, then the list is loaded again
      resetForm()
      load()
    } catch (e) {
      //this the save failed, unlock the form so the user can fix it and try again, the typed values are still there
      btns.forEach(b => {
        b.disabled = false
      })
      toast(e.message, { kind: 'error' })
    }
  }

  /**
   * asks for confirmation, deletes expense e and then shows a toast with an Undo button.
   * Undo sends the deleted record back to the server with expenses.restore. it only works while the toast is on screen.
   */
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
      //this the server answers with the deleted record, it is kept in memory only for the Undo button of the toast, ako na bahala sa php ng expenses.restore, dapat tanggapin niya ang buong record na ito
      const removed = (await post('expenses.delete', { id: e.id })).expense
      //this if the row being edited was just deleted, clear the form so it cannot save a record that no longer exists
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

  /**
   * changes the viewed day: shows the loading state, keeps the form date in step when no row is being edited, and loads the new day.
   */
  function setDay (d) {
    day = d
    items = null
    lastJson = ''
    //this the form date follows the viewed day only when no row is being edited
    if (!editing) fdate = d
    paintTop()
    paintList()
    if (!editing) paintForm()
    load()
  }

  //this onAct handles every data-act button of the page: retry, the category pick, Cancel of edit mode and the row menu
  const off = onAct(el, {
    retry: () => {
      error = null
      load()
    },
    //this category menu, only the button text is changed so the form is not redrawn and the typed amount stays
    pickCat: b =>
      runPick(b, CATEGORY, cat, v => {
        cat = v
        b.firstElementChild.textContent = CATEGORY[v]
      }),
    cancelEdit: resetForm,
    //this three dots menu of a row, Edit puts the row into the form and Delete asks for confirmation first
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
      //this edit mode, the form values come from the row, then both the form and the list are redrawn (the list highlights the row) and the amount box gets the focus
      if (v === 'edit') {
        editing = e
        cat = e.category
        fdate = ymd(e.date)
        paintForm()
        paintList()
        $('#expAmount', el).focus()
        //this on narrow screens the form is below the list, so it is scrolled into view
        if (!window.matchMedia('(min-width: 900px)').matches)
          $('#formCard', el).scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          })
      }
      if (v === 'delete') confirmDelete(e)
    }
  })
  //this one submit listener for the form, the form is replaced often so the listener sits on el and checks the id
  el.addEventListener('submit', e => {
    if (e.target.id === 'expForm') save(e)
  })
  //this keeps only digits in the amount box and limits it to 8 digits
  el.addEventListener('input', e => {
    if (e.target.id === 'expAmount')
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8)
  })
  //this the View date changed, switch to that day and show a toast with Undo to go back to the previous date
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

  //this first draw of the three boxes, then the first real load
  paintTop()
  paintList()
  paintForm()
  await load()
  //this quiet refresh every 10 seconds so expenses added by someone else appear by themselves
  const stop = poll(() => load(true), 10000)
  //this cleanup when the user leaves, it blocks late answers, stops the polling and removes the click listeners
  return () => {
    dead = true
    stop()
    off()
  }
}
