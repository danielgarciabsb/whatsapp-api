// Seletor de data e hora em estilo Material Design (M3), sem dependências.
// Expõe um elemento <schedule-picker> com as propriedades:
//   value — string "YYYY-MM-DDTHH:mm" (hora local) ou "" para envio imediato
//   min   — string no mesmo formato; os dias anteriores ficam desativados
// Integra-se com o painel: `$('#schedule').value` e `$('#schedule').min` continuam a funcionar.
;(() => {
  const yearsAhead = 10
  const pad = n => String(n).padStart(2, '0')
  const toLocal = d =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

  // Hora por omissão: hoje -> próximo múltiplo de 5 min; noutro dia -> 09:00.
  const defaultTime = d => {
    const now = new Date()
    if (!sameDay(d, now)) return { hh: 9, mm: 0 }
    const t = new Date(now.getTime() + 5 * 60000)
    if (!sameDay(t, now)) return { hh: 23, mm: 59 }
    const m = Math.ceil(t.getMinutes() / 5) * 5
    if (m === 60) { t.setHours(t.getHours() + 1); t.setMinutes(0) } else t.setMinutes(m)
    return sameDay(t, now) ? { hh: t.getHours(), mm: t.getMinutes() } : { hh: 23, mm: 59 }
  }

  const fmt = value => new Date(value).toLocaleString(i18n.locale,
    { dateStyle: 'full', timeStyle: 'short' })

  class SchedulePicker extends HTMLElement {
    constructor() {
      super()
      this._value = ''
      this._min = ''
      this._view = new Date()
      this._sel = null
      this._pendingTime = { hh: 9, mm: 0 }
      this._open = false
    }

    get open() { return this._open }
    close() { this._close() }

    set disabled(value) {
      this._trigger.disabled = this._clear.disabled = value
      if (value) this._close()
    }

    get value() { return this._value }
    set value(v) {
      this._value = v ? String(v) : ''
      if (this._value) {
        const d = new Date(this._value)
        if (!Number.isNaN(d.getTime())) {
          this._sel = { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), hh: d.getHours(), mm: d.getMinutes() }
          this._pendingTime = { hh: d.getHours(), mm: d.getMinutes() }
        } else this._sel = null
      } else this._sel = null
      if (this._field) this._refresh()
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
      const months = new Intl.DateTimeFormat(i18n.locale, { month: 'long', calendar: 'gregory' })
      this._month.replaceChildren(...Array.from({ length: 12 }, (_, month) => {
        const name = months.format(new Date(2024, month, 1))
        return new Option(name[0].toLocaleUpperCase(i18n.locale) + name.slice(1), month)
      }))
      const relative = new Intl.RelativeTimeFormat(i18n.locale, { numeric: 'auto' })
      for (const button of this.querySelectorAll('.sp-nav')) {
        const step = Number(button.dataset.step)
        const unit = Math.abs(step) === 12 ? 'year' : 'month'
        button.setAttribute('aria-label', relative.format(Math.sign(step), unit))
      }
      const weekday = new Intl.DateTimeFormat(i18n.locale, { weekday: 'narrow' })
      this.querySelectorAll('.sp-weekdays span').forEach((el, index) => {
        el.textContent = weekday.format(new Date(2024, 0, index + 1))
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
          <p class="sp-error" role="alert" hidden></p>
          <div class="sp-actions">
            <button type="button" class="sp-clear-all"></button>
            <button type="button" class="plain sp-cancel"></button>
            <button type="button" class="sp-confirm"></button>
          </div>
        </div>`
    }

    _wire() {
      this._trigger.addEventListener('click', () => this._toggle())
      this._clear.addEventListener('click', () => this._clearAll())
      for (const button of this.querySelectorAll('.sp-nav')) {
        button.addEventListener('click', () => this._shift(Number(button.dataset.step)))
      }
      for (const field of [this._month, this._year]) {
        field.addEventListener('input', event => event.stopPropagation())
        field.addEventListener('change', () => {
          this._view = new Date(Number(this._year.value), Number(this._month.value), 1)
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
          const date = new Date(Date.now() + Number(button.dataset.delay) * 60000)
          this._timeEdited = true
          this._pendingTime = { hh: date.getHours(), mm: date.getMinutes() }
          this._view = new Date(date.getFullYear(), date.getMonth(), 1)
          this._pickDay(date.getFullYear(), date.getMonth(), date.getDate())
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

    _selectionVisible() {
      return this._sel?.y === this._view.getFullYear() && this._sel.m === this._view.getMonth()
    }

    _selectionDate() {
      if (!this._selectionVisible()) return null
      const { y, m, d, hh, mm } = this._sel
      return new Date(y, m, d, hh, mm)
    }

    _selectionError(c = this._selectionDate()) {
      if (!c) return ''
      const { d, hh, mm } = this._sel
      // Date avança automaticamente uma hora local inexistente na mudança de fuso.
      if (c.getDate() !== d || c.getHours() !== hh || c.getMinutes() !== mm) return tr('invalidScheduledDate')
      const min = this._min ? new Date(this._min) : null
      return c.getTime() <= Date.now() || (min && c < min) ? tr('chooseAFutureDateAndTime') : ''
    }

    _commit() {
      if (!this._selectionVisible() || this._selectionError()) { this._refresh(); return false }
      this._value = toLocal(new Date(this._sel.y, this._sel.m, this._sel.d, this._sel.hh, this._sel.mm))
      this._refresh()
      this.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }

    _restoreDraft() {
      if (this._value) {
        const d = new Date(this._value)
        if (!Number.isNaN(d.getTime())) {
          this._sel = { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), hh: d.getHours(), mm: d.getMinutes() }
          this._pendingTime = { hh: d.getHours(), mm: d.getMinutes() }
        } else {
          this._sel = null
          this._pendingTime = defaultTime(new Date())
        }
      } else {
        this._sel = null
        this._pendingTime = defaultTime(new Date())
      }
      if (this._hour) this._hour.value = String(this._pendingTime.hh)
      if (this._minute) this._minute.value = String(this._pendingTime.mm)
    }

    _refresh() {
      if (this._value) {
        this._valueEl.textContent = fmt(this._value)
        this._valueEl.removeAttribute('data-empty')
        this._clear.hidden = false
      } else {
        this._valueEl.textContent = tr('immediate')
        this._valueEl.setAttribute('data-empty', '')
        this._clear.hidden = true
      }
      clearTimeout(this._expiryTimer)
      if (!this._pop.hidden) {
        const date = this._selectionDate()
        const error = this._selectionError(date)
        if (date && !error) {
          this._expiryTimer = setTimeout(() => this._refresh(), Math.min(date.getTime() - Date.now(), 2147483647))
        }
        this._error.textContent = error
        this._error.hidden = !error
        this._confirm.disabled = !this._selectionVisible() || !!error
        this._position()
      }
      this._trigger.setAttribute('aria-expanded', String(this._open))
    }

    _toggle() { this._open ? this._close() : this._openPick() }

    _openPick() {
      this._timeEdited = !!this._sel
      this._buildYears()
      if (this._sel && this._inRange(this._sel.y)) {
        this._view = new Date(this._sel.y, this._sel.m, 1)
      } else {
        const today = new Date()
        this._view = new Date(today.getFullYear(), today.getMonth(), 1)
        this._sel = null
        this._pendingTime = defaultTime(today)
      }
      this._hour.value = String(this._pendingTime.hh)
      this._minute.value = String(this._pendingTime.mm)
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
      this._restoreDraft()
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
      this._value = ''
      this._sel = null
      if (this._open) this._close()
      else this._restoreDraft()
      this._refresh()
      this.dispatchEvent(new Event('input', { bubbles: true }))
    }

    _preset(days) {
      const d = new Date()
      d.setDate(d.getDate() + days)
      const t = this._timeEdited ? this._pendingTime : defaultTime(d)
      this._pendingTime = t
      this._hour.value = String(t.hh)
      this._minute.value = String(t.mm)
      this._sel = { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), hh: t.hh, mm: t.mm }
      this._view = new Date(d.getFullYear(), d.getMonth(), 1)
      this._buildDays()
    }

    _buildYears() {
      this._firstYear = new Date().getFullYear()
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
      const next = new Date(this._view.getFullYear(), this._view.getMonth() + delta, 1)
      if (!this._inRange(next.getFullYear())) return
      this._view = next
      this._buildDays()
    }

    _buildDays() {
      const y = this._view.getFullYear()
      const m = this._view.getMonth()
      const first = new Date(y, m, 1)
      const offset = (first.getDay() + 6) % 7 // semana a começar à segunda
      const total = new Date(y, m + 1, 0).getDate()
      const today = new Date()
      const min = this._min ? new Date(this._min) : null
      const minDay = min ? new Date(min.getFullYear(), min.getMonth(), min.getDate()) : null
      this._month.value = String(m)
      this._year.value = String(y)
      for (const button of this.querySelectorAll('.sp-nav')) {
        const next = new Date(y, m + Number(button.dataset.step), 1)
        button.disabled = !this._inRange(next.getFullYear())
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
      const date = new Date(y, m, d)
      btn.disabled = !!(minDay && date < minDay)
      if (sameDay(date, today)) btn.classList.add('today')
      if (this._sel && this._sel.y === y && this._sel.m === m && this._sel.d === d) btn.classList.add('selected')
      btn.setAttribute('aria-label', date.toLocaleDateString(i18n.locale, { day: 'numeric', month: 'long', year: 'numeric' }))
      btn.setAttribute('aria-pressed', btn.classList.contains('selected') ? 'true' : 'false')
      if (!btn.disabled) btn.addEventListener('click', () => this._pickDay(y, m, d))
      return btn
    }

    _focusable() {
      return this._days.querySelector('.sp-day.selected:not(:disabled)')
        || this._days.querySelector('.sp-day.today:not(:disabled)')
        || this._days.querySelector('.sp-day:not(:disabled)')
    }

    _pickDay(y, m, d) {
      const t = this._sel || this._timeEdited ? this._pendingTime : defaultTime(new Date(y, m, d))
      this._pendingTime = t
      this._hour.value = String(t.hh)
      this._minute.value = String(t.mm)
      this._sel = { y, m, d, hh: t.hh, mm: t.mm }
      this._buildDays()
      this._focusable()?.focus()
    }

    _timeChanged() {
      this._timeEdited = true
      this._pendingTime = { hh: +this._hour.value, mm: +this._minute.value }
      if (this._sel) {
        this._sel.hh = this._pendingTime.hh
        this._sel.mm = this._pendingTime.mm
        this._refresh()
      }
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
          const last = new Date(+btn.dataset.y, month + 1, 0).getDate()
          const date = new Date(+btn.dataset.y, month, Math.min(+btn.dataset.d, last))
          this._focusDate(date)
          return
        }
        case 'Home': e.preventDefault(); this._jumpDay(true); return
        case 'End': e.preventDefault(); this._jumpDay(false); return
        default: return
      }
      e.preventDefault()
      this._focusDate(new Date(+btn.dataset.y, +btn.dataset.m, +btn.dataset.d + days))
    }

    _focusDate(t) {
      if (this._min) {
        const min = new Date(this._min)
        min.setHours(0, 0, 0, 0)
        if (t < min) t = min
      }
      const ty = t.getFullYear(), tm = t.getMonth(), td = t.getDate()
      if (!this._inRange(ty)) return
      if (ty !== this._view.getFullYear() || tm !== this._view.getMonth()) {
        this._view = new Date(ty, tm, 1)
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
