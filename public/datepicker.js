// Seletor de data e hora em estilo Material Design (M3).
// Expõe um elemento <schedule-picker> com as propriedades:
//   values — ocorrências confirmadas, por ordem cronológica
//   value — primeira ocorrência ou "" para envio imediato
//   min   — string no mesmo formato; os dias anteriores ficam desativados
// Integra-se com o painel: `$('#schedule').value` e `$('#schedule').min` continuam a funcionar.
;(() => {
  const yearsAhead = 10
  const pad = n => String(n).padStart(2, '0')
  // Os campos UTC representam o calendário civil sem aplicar o fuso do dispositivo.
  const calendarDate = (...parts) => new Date(Date.UTC(...parts))
  const toLocal = date => date.toISOString().slice(0, 16)
  const wallDate = ms => new Date(panelTime.localInput(ms) + 'Z')
  const todayDate = () => wallDate(Date.now())
  const sameDay = (a, b) =>
    a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() === b.getUTCDate()

  // Hora por omissão: hoje -> próximo múltiplo de 5 min; noutro dia -> 09:00.
  const defaultTime = d => {
    const now = todayDate()
    if (!sameDay(d, now)) return { hh: 9, mm: 0 }
    const t = wallDate(Date.now() + 5 * 60000)
    if (!sameDay(t, now)) return { hh: 23, mm: 59 }
    const m = Math.ceil(t.getUTCMinutes() / 5) * 5
    if (m === 60) { t.setUTCHours(t.getUTCHours() + 1); t.setUTCMinutes(0) } else t.setUTCMinutes(m)
    return sameDay(t, now) ? { hh: t.getUTCHours(), mm: t.getUTCMinutes() } : { hh: 23, mm: 59 }
  }

  const fmt = value => new Date(panelTime.timestamp(value)).toLocaleString(i18n.locale,
    { timeZone: panelTime.zone(), dateStyle: 'full', timeStyle: 'short' })

  class SchedulePicker extends HTMLElement {
    constructor() {
      super()
      this._values = []
      this._min = ''
      this._view = todayDate()
      this._dates = new Set()
      this._pendingTime = { hh: 9, mm: 0 }
      this._open = false
    }

    get open() { return this._open }
    close() { this._close() }

    set disabled(value) {
      this._trigger.disabled = this._clear.disabled = value
      if (value) this._close()
    }

    get value() { return this._values[0] ?? '' }
    set value(v) { this.values = v ? [String(v)] : [] }
    get values() { return [...this._values] }
    set values(values) {
      this._omitted = []
      this._values = [...values]
      if (this._field) this._refresh()
    }

    get draft() {
      return { values: this.values.map(value => new Date(panelTime.timestamp(value)).toISOString()),
        zone: panelTime.zone(), omitted: this._omitted ?? [] }
    }
    set draft({ values, zone, omitted }) {
      this.values = values
      if (zone === panelTime.zone()) this._omitted = omitted
    }

    get min() { return this._min }
    set min(v) {
      this._min = v ? String(v) : ''
      if (this._open) this._buildDays()
      else if (this._field) this._refresh()
    }

    connectedCallback() {
      if (this._built) return
      this._built = true
      this.innerHTML = this._template()
      this._field = this.querySelector('.sp-field')
      this._trigger = this.querySelector('.sp-trigger')
      this._valueEl = this.querySelector('.sp-value')
      this._clear = this.querySelector('.sp-clear')
      this._pop = this.querySelector('.sp-popover')
      this._month = this.querySelector('.sp-month')
      this._year = this.querySelector('.sp-year')
      this._days = this.querySelector('.sp-days')
      this._hour = this.querySelector('.sp-hour')
      this._minute = this.querySelector('.sp-minute')
      this._error = this.querySelector('.sp-error')
      this._confirm = this.querySelector('.sp-confirm')
      this._wire()
      this.localize()
    }

    localize() {
      const texts = [
        ['.sp-preset[data-preset="0"]', 'today'],
        ['.sp-preset[data-preset="1"]', 'tomorrow'],
        ['.sp-preset[data-preset="7"]', 'in1Week'],
        ['.sp-hour-label', 'hour'],
        ['.sp-add', 'addTime'],
        ['.sp-hint', 'multiDateHint'],
        ['.sp-minute-label', 'minute'],
        ['.sp-error', 'chooseAFutureDateAndTime'],
        ['.sp-clear-all', 'clear'],
        ['.sp-cancel', 'cancel'],
        ['.sp-confirm', 'schedule']
      ]
      for (const [selector, key] of texts) this.querySelector(selector).textContent = tr(key)
      const attributes = [
        ['.sp-trigger', 'aria-label', 'chooseDateAndTime'],
        ['.sp-clear', 'aria-label', 'clearSchedule'],
        ['.sp-clear', 'title', 'clearSchedule'],
        ['.sp-popover', 'aria-label', 'chooseDateAndTime'],
        ['.sp-days', 'aria-label', 'calendar'],
        ['.sp-presets', 'aria-label', 'schedulingShortcuts'],
        ['.sp-hour', 'aria-label', 'hour'],
        ['.sp-minute', 'aria-label', 'minute']
      ]
      for (const [selector, attribute, key] of attributes) this.querySelector(selector).setAttribute(attribute, tr(key))
      for (const button of this.querySelectorAll('[data-delay]')) {
        const minutes = Number(button.dataset.delay)
        button.textContent = '+' + new Intl.NumberFormat(i18n.locale, {
          style: 'unit', unit: minutes === 60 ? 'hour' : 'minute', unitDisplay: 'short'
        }).format(minutes === 60 ? 1 : minutes)
      }
      const digits = new Intl.NumberFormat(i18n.locale, { minimumIntegerDigits: 2 })
      for (const option of this.querySelectorAll('.sp-hour option, .sp-minute option')) {
        option.textContent = digits.format(+option.value)
      }
      const fields = new Intl.DisplayNames(i18n.locale, { type: 'dateTimeField' })
      this._month.setAttribute('aria-label', fields.of('month'))
      this._year.setAttribute('aria-label', fields.of('year'))
      const months = new Intl.DateTimeFormat(i18n.locale, { timeZone: 'UTC', month: 'long', calendar: 'gregory' })
      this._month.replaceChildren(...Array.from({ length: 12 }, (_, month) => {
        const name = months.format(calendarDate(2024, month, 1))
        return new Option(name[0].toLocaleUpperCase(i18n.locale) + name.slice(1), month)
      }))
      const relative = new Intl.RelativeTimeFormat(i18n.locale, { numeric: 'auto' })
      for (const button of this.querySelectorAll('.sp-nav')) {
        const step = Number(button.dataset.step)
        const unit = Math.abs(step) === 12 ? 'year' : 'month'
        button.setAttribute('aria-label', relative.format(Math.sign(step), unit))
      }
      const weekday = new Intl.DateTimeFormat(i18n.locale, { timeZone: 'UTC', weekday: 'narrow' })
      this.querySelectorAll('.sp-weekdays span').forEach((el, index) => {
        el.textContent = weekday.format(calendarDate(2024, 0, index + 1))
      })
      if (this._open) {
        this._buildYears()
        this._buildDays()
      } else this._refresh()
    }

    disconnectedCallback() {
      if (this._open) this._close()
    }

    _template() {
      const hours = Array.from({ length: 24 }, (_, i) => `<option value="${i}">${pad(i)}</option>`).join('')
      const minutes = Array.from({ length: 60 }, (_, i) => `<option value="${i}">${pad(i)}</option>`).join('')
      return `
        <div class="sp-field">
          <button type="button" class="sp-trigger" aria-haspopup="dialog" aria-expanded="false">
            <svg class="sp-icon" aria-hidden="true"><use href="#calendar"/></svg>
            <span class="sp-value" data-empty></span>
            <svg class="sp-caret" aria-hidden="true"><use href="#chevron-down"/></svg>
          </button>
          <button type="button" class="sp-clear" hidden>
            <svg aria-hidden="true"><use href="#x"/></svg>
          </button>
        </div>
        <div class="sp-popover" role="dialog" hidden>
          <p class="sp-hint"></p>
          <div class="sp-period">
            <select class="sp-month"></select>
            <div class="sp-steps">
              <button type="button" class="sp-nav sp-next" data-step="1"><svg aria-hidden="true"><use href="#chevron-down"/></svg></button>
              <button type="button" class="sp-nav sp-prev" data-step="-1"><svg aria-hidden="true"><use href="#chevron-down"/></svg></button>
            </div>
            <select class="sp-year"></select>
            <div class="sp-steps">
              <button type="button" class="sp-nav" data-step="12"><svg aria-hidden="true"><use href="#chevron-down"/></svg></button>
              <button type="button" class="sp-nav" data-step="-12"><svg aria-hidden="true"><use href="#chevron-down"/></svg></button>
            </div>
          </div>
          <div class="sp-weekdays">${Array(7).fill('<span></span>').join('')}</div>
          <div class="sp-days" role="grid"></div>
          <div class="sp-presets" role="group">
            <button type="button" class="sp-preset" data-preset="0"></button>
            <button type="button" class="sp-preset" data-preset="1"></button>
            <button type="button" class="sp-preset" data-preset="7"></button>
          </div>
          <div class="sp-presets">
            ${[15,30,60].map(n => `<button type="button" class="sp-preset" data-delay="${n}"></button>`).join('')}
          </div>
          <div class="sp-time">
            <div class="sp-time-col"><span class="sp-hour-label"></span><select class="sp-hour">${hours}</select></div>
            <span class="sp-colon">:</span>
            <div class="sp-time-col"><span class="sp-minute-label"></span><select class="sp-minute">${minutes}</select></div>
          </div>
          <div class="sp-times"></div>
          <button type="button" class="sp-add"></button>
          <div class="sp-preview"></div>
          <p class="sp-error"  role="alert" hidden></p>
          <div class="sp-actions">
            <button type="button" class="sp-clear-all"></button>
            <button type="button" class="plain sp-cancel"></button>
            <button type="button" class="sp-confirm"></button>
          </div>
        </div>`
    }

    _wire() {
      this.querySelector('.sp-add').onclick = () => {
        this._times.add(this._time())
        this._timeEdited = true
        this._refresh()
        this._hour.focus()
      }
      this._trigger.addEventListener('click', () => this._toggle())
      this._clear.addEventListener('click', () => this._clearAll())
      for (const button of this.querySelectorAll('.sp-nav')) {
        button.addEventListener('click', () => this._shift(Number(button.dataset.step)))
      }
      for (const field of [this._month, this._year]) {
        field.addEventListener('input', event => event.stopPropagation())
        field.addEventListener('change', () => {
          this._view = calendarDate(Number(this._year.value), Number(this._month.value), 1)
          this._buildDays()
        })
        field.addEventListener('keydown', event => {
          if (event.altKey || event.target !== field || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
          event.preventDefault()
          const step = field === this._year ? 12 : 1
          this._shift(event.key === 'ArrowUp' ? step : -step)
        })
      }
      this._days.addEventListener('keydown', e => this._gridKey(e))
      this._hour.addEventListener('change', () => this._timeChanged())
      this._minute.addEventListener('change', () => this._timeChanged())
      this.querySelector('.sp-clear-all').addEventListener('click', () => this._clearAll())
      this.querySelector('.sp-cancel').onclick = () => this._close()
      for (const button of this.querySelectorAll('[data-delay]')) {
        button.onclick = () => {
          const date = wallDate(Date.now() + Number(button.dataset.delay) * 60000)
          this._timeEdited = true
          this._setTime(toLocal(date).slice(11))
          this._view = calendarDate(date.getUTCFullYear(), date.getUTCMonth(), 1)
          this._pickDay(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), true)
        }
      }
      this.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => this._preset(+b.dataset.preset)))
      this._confirm.addEventListener('click', () => { if (!this._commit()) return; this._close() })
      this._onDocDown = e => {
        // Não reativar o envio entre o pointerdown e o click sobre o botão desativado.
        if (e.target.closest('button[type=submit]:disabled')) return
        if (!this.contains(e.target)) this._close()
      }
      this._onDocKey = e => {
        if (e.key !== 'Escape' || e.target instanceof HTMLOptionElement) return
        e.preventDefault()
        this._close()
      }
      this._onScroll = event => {
        if (this._pop.contains(event.target)) return
        // O scroll que revelou o botão pode chegar depois da abertura.
        const { top, left } = this._field.getBoundingClientRect()
        if (top !== this._anchor.top || left !== this._anchor.left) this._close()
      }
      this._onResize = () => this._position()
    }

    _time() {
      return pad(this._pendingTime.hh) + ':' + pad(this._pendingTime.mm)
    }

    _setTime(time) {
      const [hh, mm] = time.split(':').map(Number)
      this._pendingTime = { hh, mm }
      this._hour.value = String(hh)
      this._minute.value = String(mm)
    }

    _combinations() {
      const times = [...new Set([...this._times, this._time()])].sort()
      return [...this._dates].sort().flatMap(day => times.map(time => day + 'T' + time))
    }

    _commit() {
      this._refresh()
      if (this._confirm.disabled) return false
      const all = this._combinations()
      this.values = all.filter(value => !this._excluded.has(value))
      this._omitted = all.filter(value => this._excluded.has(value))
      this.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }

    _restoreDraft() {
      const local = this.values.map(value => panelTime.localInput(panelTime.timestamp(value)))
      const combinations = local.concat(this._omitted ?? [])
      this._dates = new Set(combinations.map(value => value.slice(0, 10)))
      this._times = new Set(combinations.map(value => value.slice(11)))
      this._timeEdited = !!local.length
      if (local.length) {
        const time = local.at(-1).slice(11)
        this._times.delete(time)
        this._setTime(time)
      } else {
        this._pendingTime = defaultTime(todayDate())
        this._setTime(this._time())
      }
      const selected = new Set(local)
      this._excluded = new Set(this._combinations().filter(value => !selected.has(value)))
    }

    _renderSelection() {
      const times = new Set([...this._times, this._time()])
      const add = this.querySelector('.sp-add')
      add.hidden = this.single
      add.disabled = this._times.has(this._time())
      this.querySelector('.sp-hint').hidden = this.single
      const chips = this.querySelector('.sp-times')
      chips.replaceChildren()
      const button = (label, action, removed = false) => {
        const el = document.createElement('button')
        el.type = 'button'
        el.textContent = label + (removed ? ' +' : ' ×')
        el.setAttribute('aria-label', (removed ? tr('addTime') + ' ' : tr('remove')) + label)
        el.classList.toggle('excluded', removed)
        el.onclick = () => { action(); this._refresh() }
        return el
      }
      if (times.size > 1 || add.disabled) for (const time of times) {
        const chip = button(time, () => {
          this._times.delete(time)
          if (time === this._time() && this._times.size) {
            const next = [...this._times].pop()
            this._times.delete(next)
            this._setTime(next)
          }
        })
        chips.append(chip)
      }
      const preview = this.querySelector('.sp-preview')
      const all = this._combinations()
      const dates = all.filter(value => !this._excluded.has(value))
      preview.replaceChildren()
      let error = ''
      const format = new Intl.DateTimeFormat(i18n.locale, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })
      for (const value of all) {
        const removed = this._excluded.has(value)
        const instant = panelTime.timestamp(value)
        const invalid = !Number.isFinite(instant) || instant <= Date.now() || value < this._min
        if (!removed && invalid) error = Number.isFinite(instant) ? tr('chooseAFutureDateAndTime') : tr('invalidScheduledDate')
        if (all.length > 1 || removed) {
          const row = button(format.format(new Date(value + 'Z')), () => {
            if (removed) this._excluded.delete(value)
            else this._excluded.add(value)
          }, removed)
          row.classList.toggle('invalid', invalid && !removed)
          preview.append(row)
        }
      }
      if (dates.length && !error) {
        this._expiryTimer = setTimeout(() => this._refresh(), Math.min(panelTime.timestamp(dates[0]) - Date.now(), 2147483647))
      }
      this._error.textContent = error
      this._error.hidden = !error
      this._confirm.textContent = dates.length > 1 ? tr('scheduleMany', { count: dates.length }) : tr('schedule')
      this._confirm.disabled = !dates.length || !!error || (all.length === 1 && !this._days.querySelector('.selected'))
    }

    _refresh() {
      if (this.value) {
        this._valueEl.textContent = this._values.length > 1 ? tr('scheduleMany', { count: this._values.length }) : fmt(this.value)
        this._valueEl.removeAttribute('data-empty')
        this._clear.hidden = false
      } else {
        this._valueEl.textContent = tr('immediate')
        this._valueEl.setAttribute('data-empty', '')
        this._clear.hidden = true
      }
      clearTimeout(this._expiryTimer)
      if (!this._pop.hidden) {
        this._renderSelection()
        this._position()
      }
      this._trigger.setAttribute('aria-expanded', String(this._open))
    }

    _toggle() { this._open ? this._close() : this._openPick() }

    _openPick() {
      this._restoreDraft()
      this._buildYears()
      const first = this.value ? wallDate(panelTime.timestamp(this.value)) : todayDate()
      this._view = calendarDate(first.getUTCFullYear(), first.getUTCMonth(), 1)
      this._buildDays()
      this._open = true
      this._pop.hidden = false
      this.dispatchEvent(new Event('schedule-toggle'))
      this._refresh()
      const target = this._focusable()
      if (target) target.focus()
      else this._hour.focus()
      document.addEventListener('pointerdown', this._onDocDown)
      document.addEventListener('keydown', this._onDocKey)
      document.addEventListener('scroll', this._onScroll, true)
      window.addEventListener('resize', this._onResize)
    }

    _close() {
      if (!this._open) return
      this._open = false
      this._pop.hidden = true
      this._refresh()
      document.removeEventListener('pointerdown', this._onDocDown)
      document.removeEventListener('keydown', this._onDocKey)
      document.removeEventListener('scroll', this._onScroll, true)
      window.removeEventListener('resize', this._onResize)
      this._trigger.setAttribute('aria-expanded', 'false')
      this._trigger.focus()
      this.dispatchEvent(new Event('schedule-toggle'))
    }

    _clearAll() {
      this.value = ''
      if (this._open) this._close()
      this._refresh()
      this.dispatchEvent(new Event('input', { bubbles: true }))
    }

    _preset(days) {
      const d = todayDate()
      d.setUTCDate(d.getUTCDate() + days)
      this._view = calendarDate(d.getUTCFullYear(), d.getUTCMonth(), 1)
      this._pickDay(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), true)
    }

    _buildYears() {
      this._firstYear = todayDate().getUTCFullYear()
      const digits = new Intl.NumberFormat(i18n.locale, { useGrouping: false })
      this._year.replaceChildren(...Array.from({ length: yearsAhead + 1 }, (_, index) => {
        const year = this._firstYear + index
        return new Option(digits.format(year), year)
      }))
    }

    _inRange(year) {
      return year >= this._firstYear && year <= this._firstYear + yearsAhead
    }

    _shift(delta) {
      const next = calendarDate(this._view.getUTCFullYear(), this._view.getUTCMonth() + delta, 1)
      if (!this._inRange(next.getUTCFullYear())) return
      this._view = next
      this._buildDays()
    }

    _buildDays() {
      const y = this._view.getUTCFullYear()
      const m = this._view.getUTCMonth()
      const first = calendarDate(y, m, 1)
      const offset = (first.getUTCDay() + 6) % 7 // semana a começar à segunda
      const total = calendarDate(y, m + 1, 0).getUTCDate()
      const today = todayDate()
      const min = this._min ? new Date(this._min + 'Z') : null
      const minDay = min ? calendarDate(min.getUTCFullYear(), min.getUTCMonth(), min.getUTCDate()) : null
      this._month.value = String(m)
      this._year.value = String(y)
      for (const button of this.querySelectorAll('.sp-nav')) {
        const next = calendarDate(y, m + Number(button.dataset.step), 1)
        button.disabled = !this._inRange(next.getUTCFullYear())
      }
      const frag = document.createDocumentFragment()
      for (let i = 0; i < offset; i++) frag.appendChild(document.createElement('span'))
      for (let d = 1; d <= total; d++) frag.appendChild(this._day(y, m, d, today, minDay))
      this._days.replaceChildren(frag)
      this._days.querySelectorAll('.sp-day').forEach(b => { b.tabIndex = -1 })
      const target = this._focusable()
      if (target) target.tabIndex = 0
      if (this._open) this._refresh()
    }

    _day(y, m, d, today, minDay) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'sp-day'
      btn.textContent = i18n.number(d)
      btn.dataset.y = String(y)
      btn.dataset.m = String(m)
      btn.dataset.d = String(d)
      const date = calendarDate(y, m, d)
      btn.disabled = !!(minDay && date < minDay)
      if (sameDay(date, today)) btn.classList.add('today')
      if (this._dates.has(toLocal(date).slice(0, 10))) btn.classList.add('selected')
      btn.setAttribute('aria-label', date.toLocaleDateString(i18n.locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }))
      btn.setAttribute('aria-pressed', btn.classList.contains('selected') ? 'true' : 'false')
      if (!btn.disabled) btn.addEventListener('click', () => this._pickDay(y, m, d))
      return btn
    }

    _focusable() {
      return this._days.querySelector('.sp-day.selected:not(:disabled)')
        || this._days.querySelector('.sp-day.today:not(:disabled)')
        || this._days.querySelector('.sp-day:not(:disabled)')
    }

    _pickDay(y, m, d, preset = false) {
      const date = calendarDate(y, m, d)
      const day = toLocal(date).slice(0, 10)
      if (this.single || (preset && this._values.length === 1 && this._dates.size === 1)) this._dates.clear()
      if (!this._dates.size && !this._timeEdited) {
        this._pendingTime = defaultTime(date)
        this._setTime(this._time())
      }
      if (this._dates.has(day) && !preset) this._dates.delete(day)
      else this._dates.add(day)
      this._buildDays()
      this._focusDate(date)
    }

    _timeChanged() {
      this._timeEdited = true
      this._pendingTime = { hh: +this._hour.value, mm: +this._minute.value }
      this._refresh()
    }

    _gridKey(e) {
      const btn = e.target.closest('.sp-day')
      if (!btn) return
      let days = null
      switch (e.key) {
        case 'ArrowLeft': days = document.documentElement.dir === 'rtl' ? 1 : -1; break
        case 'ArrowRight': days = document.documentElement.dir === 'rtl' ? -1 : 1; break
        case 'ArrowUp': days = -7; break
        case 'ArrowDown': days = 7; break
        case 'PageUp':
        case 'PageDown': {
          e.preventDefault()
          const month = +btn.dataset.m + (e.key === 'PageUp' ? -1 : 1)
          const last = calendarDate(+btn.dataset.y, month + 1, 0).getUTCDate()
          const date = calendarDate(+btn.dataset.y, month, Math.min(+btn.dataset.d, last))
          this._focusDate(date)
          return
        }
        case 'Home': e.preventDefault(); this._jumpDay(true); return
        case 'End': e.preventDefault(); this._jumpDay(false); return
        default: return
      }
      e.preventDefault()
      this._focusDate(calendarDate(+btn.dataset.y, +btn.dataset.m, +btn.dataset.d + days))
    }

    _focusDate(t) {
      if (this._min) {
        const min = new Date(this._min + 'Z')
        min.setUTCHours(0, 0, 0, 0)
        if (t < min) t = min
      }
      const ty = t.getUTCFullYear(), tm = t.getUTCMonth(), td = t.getUTCDate()
      if (!this._inRange(ty)) return
      if (ty !== this._view.getUTCFullYear() || tm !== this._view.getUTCMonth()) {
        this._view = calendarDate(ty, tm, 1)
        this._buildDays()
      }
      const target = this._days.querySelector(`.sp-day[data-y="${ty}"][data-m="${tm}"][data-d="${td}"]`)
      if (target && !target.disabled) {
        this._days.querySelectorAll('.sp-day').forEach(b => { b.tabIndex = -1 })
        target.tabIndex = 0
        target.focus()
      }
    }

    _jumpDay(first) {
      const days = [...this._days.querySelectorAll('.sp-day:not(:disabled)')]
      if (!days.length) return
      const target = first ? days[0] : days[days.length - 1]
      this._days.querySelectorAll('.sp-day').forEach(b => { b.tabIndex = -1 })
      target.tabIndex = 0
      target.focus()
    }

    _position() {
      const pop = this._pop
      this._anchor = this._field.getBoundingClientRect()
      if (matchMedia('(max-width: 520px)').matches) { pop.style.cssText = ''; return }
      const r = this._anchor
      pop.style.maxHeight = Math.max(260, Math.max(r.top, innerHeight - r.bottom) - 16) + 'px'
      const w = pop.offsetWidth
      const h = pop.offsetHeight
      const left = Math.min(r.left, innerWidth - w - 8)
      let top = r.bottom + 8
      if (top + h > innerHeight - 8) top = r.top - h - 8
      pop.style.left = Math.round(Math.max(8, left)) + 'px'
      pop.style.top = Math.round(Math.max(8, Math.min(top, innerHeight - h - 8))) + 'px'
    }
  }

  customElements.define('schedule-picker', SchedulePicker)
})()
