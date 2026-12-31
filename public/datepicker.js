// Copyright (c) 2026 https://github.com/danielgarciabsb
// O rascunho guarda as regras por dia. Só os instantes confirmados saem para a API.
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

  const dayKey = date => toLocal(date).slice(0, 10)
  const civil = day => new Date(day + 'T00:00Z')
  const emptyDay = () => ({ times: [], intervals: [] })
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
  const clock = n => pad(Math.floor(n / 60)) + ':' + pad(n % 60)
  const unique = times => [...new Set(times)].sort()
  const dateLabel = (day, short = false) => civil(day).toLocaleDateString(i18n.locale, {
    timeZone: 'UTC', weekday: short ? 'short' : 'long', month: short ? 'short' : 'long', day: 'numeric', year: 'numeric'
  })
  const unitLabel = (every, unit, unitDisplay = 'short') => new Intl.NumberFormat(i18n.locale,
    { style: 'unit', unit, unitDisplay }).format(every)
  const intervalLabel = rule => rule.start + ' – ' + rule.end + ' · ' + tr('repeatEvery') + ' ' + unitLabel(rule.every, rule.unit)
  const sendCount = count => tr(count === 1 ? 'oneSend' : 'sendCount', { count })

  function expand(rule) {
    const step = rule.every * (rule.unit === 'hour' ? 60 : 1)
    const result = []
    const last = minutes(rule.end)
    for (let n = minutes(rule.start); n <= last; n += step) result.push(clock(n))
    return result
  }

  // As exclusões pertencem à regra para que a união de duas agendas mantenha
  // uma ocorrência presente numa delas, mesmo que esteja excluída na outra.
  function occurrences({ times, intervals }) {
    const included = new Set(times.filter(Boolean))
    const excluded = new Set()
    for (const rule of intervals) {
      for (const time of expand(rule)) {
        if (rule.excluded.includes(time)) excluded.add(time)
        else included.add(time)
      }
    }
    return { times: [...included].sort(), excluded: [...excluded].filter(t => !included.has(t)).sort() }
  }

  function button(label, className, click, description) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = className
    el.textContent = label
    el.onclick = click
    if (description) el.setAttribute('aria-label', description)
    return el
  }

  class SchedulePicker extends HTMLElement {
    _values = []
    _min = ''
    _limit = Infinity
    _open = false
    _find = selector => this.querySelector(selector)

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
      this._saved = null
      this._resolved = new Map()
      this._values = [...values]
      if (this._trigger) this._refreshField()
    }

    get draft() {
      return { values: this.values.map(value =>
        new Date(this._resolved?.get(value) ?? panelTime.timestamp(value)).toISOString()),
        zone: panelTime.zone(), days: structuredClone(this._saved) }
    }
    set draft({ values, zone, days }) {
      this.values = values
      if (zone === panelTime.zone()) this._saved = structuredClone(days)
    }

    get limit() { return this._limit }
    set limit(value) {
      if (value === this._limit) return
      this._limit = value
      if (this.open) this._review()
    }

    get min() { return this._min }
    set min(v) {
      this._min = v ? String(v) : ''
      if (this.open) {
        this._buildDays()
        this._review()
      }
    }

    connectedCallback() {
      if (this._trigger) return
      this.innerHTML = this._template()
      this._trigger = this._find('.sp-trigger')
      this._valueEl = this._find('.sp-value')
      this._clear = this._find('.sp-clear')
      this._pop = this._find('.sp-popover')
      this._month = this._find('.sp-month')
      this._year = this._find('.sp-year')
      this._days = this._find('.sp-days')
      this._error = this._find('.sp-error')
      this._confirm = this._find('.sp-confirm')
      this._wire()
      this.localize()
    }

    localize() {
      for (const el of this.querySelectorAll('[data-sp-text]')) el.textContent = tr(el.dataset.spText)
      for (const el of this.querySelectorAll('[data-sp-label]')) el.setAttribute('aria-label', tr(el.dataset.spLabel))
      this._clear.title = tr('clearSchedule')
      for (const el of this.querySelectorAll('[data-delay]')) {
        const n = Number(el.dataset.delay)
        el.textContent = '+' + (n === 60 ? unitLabel(1, 'hour') : unitLabel(n, 'minute'))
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
      this._refreshField()
      if (this.open) {
        this._buildYears()
        this._render()
      }
    }

    disconnectedCallback() { this._close() }

    _template() {
      const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`
      return `
        <div class="sp-field">
          <button type="button" class="sp-trigger" aria-haspopup="dialog" aria-expanded="false" data-sp-label="chooseDateAndTime">
            <svg class="sp-icon" aria-hidden="true"><use href="#calendar"/></svg>
            <span class="sp-value" data-empty></span>
            <svg class="sp-caret" aria-hidden="true"><use href="#chevron-down"/></svg>
          </button>
          <button type="button" class="sp-clear" data-sp-label="clearSchedule" hidden>${icon('x')}</button>
        </div>
        <dialog class="sp-popover" data-sp-label="chooseDateAndTime">
          <div class="sp-heading">
            <strong data-sp-text="scheduleMessage"></strong>
            <small class="sp-zone"></small>
            <button type="button" class="modal-close" data-sp-label="close">${icon('x')}</button>
          </div>
          <div class="sp-scroll">
            <div class="sp-layout">
              <div class="sp-left">
                <button type="button" class="sp-collapse"><span data-sp-text="calendar"></span>${icon('chevron-down')}</button>
                <div class="sp-calendar">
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
                  <div class="sp-days" role="group" data-sp-label="calendar"></div>
                  <div class="sp-presets" role="group" data-sp-label="schedulingShortcuts">
                    ${['today','tomorrow','in1Week'].map((key,i) => `<button type="button" class="sp-preset" data-preset="${[0,1,7][i]}" data-sp-text="${key}"></button>`).join('')}
                  </div>
                  <div class="sp-presets sp-delays">
                    ${[15,30,60].map(n => `<button type="button" class="sp-preset" data-delay="${n}"></button>`).join('')}
                  </div>
                </div>
              </div>
              <div class="sp-editor">
                <strong class="sp-date" tabindex="-1"></strong>
                <div class="sp-normal">
                  <div class="sp-times"></div>
                  <div class="sp-intervals"></div>
                  <div class="sp-more">
                    <button type="button" class="sp-add"><span aria-hidden="true">＋</span><span data-sp-text="addTime"></span></button>
                    <button type="button" class="sp-repeat" data-sp-text="addRepeat"></button>
                    <button type="button" class="sp-copy">${icon('copy')}<span data-sp-text="copyTimes"></span></button>
                  </div>
                </div>
                <div class="sp-rule" hidden>
                  <b data-sp-text="repeatDay"></b>
                  <div class="sp-pair">
                    <label><span data-sp-text="startTime"></span><input type="time" class="sp-start" dir="ltr"></label>
                    <label><span data-sp-text="endTime"></span><input type="time" class="sp-end" dir="ltr"></label>
                  </div>
                  <label><span data-sp-text="repeatEvery"></span><input type="number" class="sp-every" min="1" step="1" inputmode="numeric"></label>
                  <select class="sp-unit" data-sp-label="queueInterval">
                    <option value="minute" data-sp-text="minutesUnit"></option>
                    <option value="hour" data-sp-text="hoursUnit"></option>
                  </select>
                  <div class="sp-forecast" aria-live="polite"></div>
                </div>
                <div class="sp-copying" hidden>
                  <p data-sp-text="copyHint"></p>
                  <select class="sp-mode" data-sp-label="copyTimes">
                    <option value="merge" data-sp-text="mergeTimes"></option>
                    <option value="replace" data-sp-text="replaceTimes"></option>
                  </select>
                  <div class="sp-destinations"></div>
                </div>
                <p class="sp-error" role="alert" hidden></p>
              </div>
            </div>
            <div class="sp-summary">
              <strong data-sp-text="scheduleSummary"></strong>
              <div class="sp-preview"></div>
            </div>
          </div>
          <div class="sp-footer">
            <div class="sp-total" aria-live="polite"></div>
            <div class="sp-subactions" hidden>
              <button type="button" class="plain sp-abort" data-sp-text="cancel"></button>
              <button type="button" class="primary sp-accept"></button>
            </div>
            <div class="sp-actions">
              <button type="button" class="sp-clear-all" data-sp-text="clear"></button>
              <button type="button" class="plain sp-cancel" data-sp-text="cancel"></button>
              <button type="button" class="primary sp-confirm" data-sp-text="applyTimes"></button>
            </div>
          </div>
        </dialog>`
    }

    _wire() {
      this._trigger.onclick = () => this._openPick()
      this._clear.onclick = this._find('.sp-clear-all').onclick = () => this._commit([])
      this._find('.sp-cancel').onclick = this._find('.modal-close').onclick = () => this._close()
      this._pop.oncancel = e => { e.preventDefault(); this._close() }
      this._pop.onclose = () => { if (!this._pop.open) this._close() }
      this._pop.onkeydown = e => {
        if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault()
      }
      this._pop.oninput = e => {
        e.stopPropagation()
        if (e.target.closest('.sp-rule, .sp-copying')) this._review()
      }
      this._find('.sp-collapse').onclick = () => this._collapse(!this._pop.hasAttribute('data-collapsed'))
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
      for (const el of this.querySelectorAll('[data-preset]')) {
        el.onclick = () => {
          const d = todayDate()
          d.setUTCDate(d.getUTCDate() + Number(el.dataset.preset))
          this._pickDay(dayKey(d), true)
        }
      }
      for (const el of this.querySelectorAll('[data-delay]')) {
        el.onclick = () => {
          const value = panelTime.localInput(Date.now() + Number(el.dataset.delay) * 60000)
          this._pickDay(value.slice(0, 10), true, value.slice(11))
        }
      }
      this._find('.sp-add').onclick = () => {
        this._auto = this._initial = false
        const times = this._current.times
        if (!times.includes('')) times.push('')
        this._render()
        this.querySelectorAll('.sp-time input')[times.indexOf('')].focus()
      }
      this._find('.sp-repeat').onclick = () => this._editRule()
      this._find('.sp-copy').onclick = () => {
        this._destinations = new Set()
        this._find('.sp-mode').value = 'merge'
        this._collapse(false)
        this._render()
        this._focusable()?.focus()
      }
      this._find('.sp-abort').onclick = () => this._endOperation()
      this._find('.sp-accept').onclick = () => {
        const result = this._review()
        if (this._find('.sp-accept').disabled) return
        this._agenda = result.agenda
        this._auto = this._initial = false
        this._endOperation()
      }
      this._confirm.onclick = () => {
        const result = this._review()
        if (!this._confirm.disabled) this._commit(result.values)
      }
    }

    _refreshField() {
      this._valueEl.textContent = !this.value ? tr('immediate')
        : this._values.length > 1 ? tr('scheduleMany', { count: this._values.length })
        : new Date(panelTime.timestamp(this.value)).toLocaleString(i18n.locale, {
          timeZone: panelTime.zone(), dateStyle: 'full', timeStyle: 'short'
        })
      this._valueEl.toggleAttribute('data-empty', !this.value)
      this._clear.hidden = !this.value
    }

    _openPick() {
      this._agenda = new Map(structuredClone(this._saved))
      // Sem regras (edição individual ou mudança de fuso), manter os instantes da API.
      if (!this._saved) for (const value of this.values) {
        const local = panelTime.localInput(panelTime.timestamp(value))
        const day = local.slice(0, 10)
        if (!this._agenda.has(day)) this._agenda.set(day, emptyDay())
        this._agenda.get(day).times.push(local.slice(11))
      }
      this._initial = !this.value
      this._auto = false
      this._ruleIndex = null
      this._destinations = null
      this._expanded = new Set()
      this._instants = new Map()
      for (const value of this.values) {
        const instant = this._resolved?.get(value) ?? panelTime.timestamp(value)
        if (!Number.isFinite(instant)) continue
        const local = panelTime.localInput(instant)
        const key = local.slice(0, 10) + 'T' + local.slice(11, 16)
        if (!this._instants.has(key)) this._instants.set(key, instant)
      }
      this._open = true
      this._collapse(false)
      this._buildYears()
      if (this.value) this._active = dayKey(wallDate(this._resolved?.get(this.value) ?? panelTime.timestamp(this.value)))
      else {
        const today = todayDate()
        const day = dayKey(today)
        const def = defaultTime(civil(day))
        const initialInstant = panelTime.timestamp(day + 'T' + pad(def.hh) + ':' + pad(def.mm))
        if (Number.isFinite(initialInstant) && initialInstant > Date.now()) this._active = day
        else {
          const next = new Date(today)
          next.setUTCDate(next.getUTCDate() + 1)
          this._active = dayKey(next)
        }
      }
      this._view = civil(this._active)
      if (this._initial) this._addDay(this._active)
      this._render()
      this._pop.showModal()
      this._trigger.setAttribute('aria-expanded', 'true')
      this.dispatchEvent(new Event('schedule-toggle'))
      this._focusable()?.focus({ preventScroll: true })
      this._find('.sp-scroll').scrollTop = 0
    }

    _collapse(collapsed) {
      this._pop.toggleAttribute('data-collapsed', collapsed)
      this._find('.sp-collapse').setAttribute('aria-expanded', String(!collapsed))
    }

    _close() {
      if (!this.open) return
      clearTimeout(this._expiryTimer)
      this._open = false
      this._pop.close()
      this._trigger.setAttribute('aria-expanded', 'false')
      this._trigger.focus()
      this.dispatchEvent(new Event('schedule-toggle'))
    }

    _commit(values) {
      this.values = values
      this._resolved = new Map(values.map(value => [value, this._instants.get(value)]))
      if (values.length) {
        this._saved = structuredClone([...this._agenda].filter(([, day]) => day.times.length || day.intervals.length))
        for (const [, day] of this._saved) day.times = unique(day.times)
      }
      this._close()
      this.dispatchEvent(new Event('input', { bubbles: true }))
    }

    get _current() { return this._agenda.get(this._active) }

    _addDay(day, time) {
      const { hh, mm } = defaultTime(civil(day))
      this._auto = !time
      this._agenda.set(day, { times: [time || pad(hh) + ':' + pad(mm)], intervals: [] })
    }

    _pickDay(day, shortcut = false, time) {
      if (this._destinations) {
        if (day === this._active) return
        if (this._destinations.has(day)) this._destinations.delete(day)
        else this._destinations.add(day)
      } else {
        const move = this.single || this._initial ||
          (shortcut && this._values.length === 1 && this._agenda.size === 1 && this._current.times.length === 1 && !this._current.intervals.length)
        if (move) {
          if (!this._auto) time ??= this._current.times[0]
          this._agenda.clear()
        }
        if (!this._agenda.has(day)) this._addDay(day, time)
        else if (time) {
          const target = this._agenda.get(day)
          target.times = unique([...target.times, time])
          this._auto = false
        } else if (this._active !== day) this._auto = false
        this._initial = false
        this._active = day
      }
      this._view = civil(day)
      this._render()
      this._focusDate(this._view)
      if (!this._destinations) {
        this._find('.sp-times').scrollIntoView({ block: 'nearest' })
      }
    }

    _endOperation() {
      const copy = !!this._destinations
      this._ruleIndex = null
      this._destinations = null
      this._view = civil(this._active)
      this._render()
      this._find(copy ? '.sp-copy' : '.sp-repeat').focus()
    }

    _editRule(index = -1) {
      this._ruleIndex = index
      const rule = this._current.intervals[index]
      const start = this._active === dayKey(todayDate()) ? minutes(this._current.times[0] || '08:00') : 480
      this._find('.sp-start').value = rule?.start ?? clock(start)
      this._find('.sp-end').value = rule?.end ?? clock(Math.min(1439, start + 240))
      this._find('.sp-every').value = rule?.every ?? 30
      this._find('.sp-unit').value = rule?.unit ?? 'minute'
      this._collapse(true)
      this._render()
      this._find('.sp-start').focus()
    }

    _render() {
      const editing = this._ruleIndex !== null
      const copying = !!this._destinations
      this._find('.sp-zone').textContent = tr('timeZone') + ' · ' + panelTime.zone()
      this._find('.sp-date').textContent = dateLabel(this._active)
      this._find('.sp-normal').hidden = editing || copying
      this._find('.sp-more').hidden = !!this.single
      this._find('.sp-rule').hidden = !editing
      this._find('.sp-copying').hidden = !copying
      this._find('.sp-subactions').hidden = !editing && !copying
      this._find('.sp-accept').textContent = tr(copying ? 'copy' : this._ruleIndex === -1 ? 'add' : 'save')
      this._find('.sp-delays').hidden = copying
      for (const el of this.querySelectorAll('[data-preset]')) {
        const d = todayDate()
        d.setUTCDate(d.getUTCDate() + Number(el.dataset.preset))
        el.disabled = copying && dayKey(d) === this._active
      }
      this._find('.sp-left').inert = editing
      this._find('.sp-actions').hidden = editing || copying
      this._find('.sp-heading strong').textContent = tr(copying ? 'copyTimes' : this.single ? 'editSchedule' : 'scheduleMessage')
      this._buildDays()
      if (!editing && !copying) this._renderTimes()
      this._review()
    }

    _renderTimes() {
      const { times, intervals } = this._current
      const list = this._find('.sp-times')
      list.replaceChildren()
      const remove = (items, index, label) => button('×', 'sp-remove', () => {
        items.splice(index, 1)
        this._auto = this._initial = false
        this._render()
        this._find('.sp-add').focus()
      }, tr('remove') + ' ' + label)
      for (const [index, time] of times.entries()) {
        const row = document.createElement('div')
        row.className = 'sp-time'
        const field = document.createElement('input')
        field.type = 'time'
        field.dir = 'ltr'
        field.value = time
        field.setAttribute('aria-label', tr('hour') + ' ' + i18n.number(index + 1))
        const clear = remove(times, index, time || tr('hour'))
        field.oninput = () => {
          times[index] = field.value
          clear.setAttribute('aria-label', tr('remove') + ' ' + (field.value || tr('hour')))
          this._auto = false
          this._review()
        }
        row.append(field)
        if (!this.single) row.append(clear)
        list.append(row)
      }
      const rules = this._find('.sp-intervals')
      rules.replaceChildren()
      for (const [index, rule] of intervals.entries()) {
        const row = document.createElement('div')
        const label = intervalLabel(rule)
        row.append(button(label, 'sp-edit', () => this._editRule(index), tr('edit') + ' ' + label),
          remove(intervals, index, label))
        rules.append(row)
      }
    }

    _copyDays(agenda) {
      const merge = this._find('.sp-mode').value === 'merge'
      for (const day of this._destinations) {
        const target = merge && agenda.has(day) ? agenda.get(day) : emptyDay()
        const source = structuredClone(this._current)
        const intervals = [...target.intervals]
        for (const rule of source.intervals) {
          if (!intervals.some(item => JSON.stringify(item) === JSON.stringify(rule))) intervals.push(rule)
        }
        agenda.set(day, { times: unique([...target.times, ...source.times]), intervals })
      }
      this._find('.sp-destinations').textContent = [...this._destinations].sort().map(day => dateLabel(day, true)).join(' · ')
    }

    _previewRule(agenda) {
      const start = this._find('.sp-start').value
      const end = this._find('.sp-end').value
      const every = this._find('.sp-every').valueAsNumber
      const unit = this._find('.sp-unit').value
      const preview = this._find('.sp-forecast')
      preview.textContent = ''
      const validStep = Number.isSafeInteger(every) && every > 0 && every * (unit === 'hour' ? 60 : 1) < 1440
      this._find('.sp-every').setAttribute('aria-invalid', String(!validStep))
      this._find('.sp-start').setAttribute('aria-invalid', String(!start))
      this._find('.sp-end').setAttribute('aria-invalid', String(!end || end <= start))
      if (!start || !end || end <= start || !validStep) return tr('invalidRepeat')
      for (const [selector, time] of [['.sp-start', start], ['.sp-end', end]]) {
        if (Number.isFinite(panelTime.timestamp(this._active + 'T' + time))) continue
        this._find(selector).setAttribute('aria-invalid', 'true')
        return time + ' · ' + tr('invalidScheduledDate')
      }
      const target = structuredClone(this._current)
      const index = this._ruleIndex
      const rule = { start, end, every, unit, excluded: target.intervals[index]?.excluded ?? [] }
      if (index === -1) {
        if (this._auto) target.times = []
        target.intervals.push(rule)
      } else target.intervals[index] = rule
      const times = expand(rule).filter(t => !rule.excluded.includes(t))
      const sample = times.length > 5 ? [...times.slice(0, 3), '…', times.at(-1)] : times
      preview.textContent = sendCount(times.length) + ' · ' + sample.join(' · ')
      agenda.set(this._active, target)
      return ''
    }

    // A pré-visualização e a confirmação avaliam exatamente a mesma agenda.
    _review() {
      const agenda = new Map(this._agenda)
      const editing = this._ruleIndex !== null
      const copying = !!this._destinations
      if (copying) this._copyDays(agenda)
      let error = editing ? this._previewRule(agenda) : ''
      const rows = [...agenda.keys()].sort().map(day => ({ day, ...occurrences(agenda.get(day)) }))
      const values = rows.flatMap(row => row.times.map(time => row.day + 'T' + time))
      const excessive = !this.single && values.length > this.limit
      const invalid = new Set()
      let next = Infinity
      const now = Date.now()
      if (!excessive) for (const value of values) {
        if (!this._instants.has(value)) this._instants.set(value, panelTime.timestamp(value))
        const instant = this._instants.get(value)
        if (!Number.isFinite(instant) || instant <= now || value < this._min) {
          invalid.add(value)
          const message = tr(Number.isFinite(instant) ? 'chooseAFutureDateAndTime' : 'invalidScheduledDate')
          error ||= !editing && value.startsWith(this._active) ? message
            : dateLabel(value.slice(0, 10), true) + ' · ' + value.slice(11) + ' · ' + message
        } else next = Math.min(next, instant)
      }
      clearTimeout(this._expiryTimer)
      if (Number.isFinite(next)) this._expiryTimer = setTimeout(() => this._review(), Math.min(next - now, 2147483647))

      for (const [day, config] of agenda) {
        if (config.times.includes('')) error ||= dateLabel(day, true) + ' · ' + tr('invalidScheduledDate')
      }
      for (const field of this.querySelectorAll('.sp-time input')) {
        field.setAttribute('aria-invalid', String(!field.value || invalid.has(this._active + 'T' + field.value)))
      }
      const total = this._find('.sp-total')
      const days = rows.filter(row => row.times.length).length
      total.textContent = unitLabel(days, 'day', 'long') + ' · ' + sendCount(values.length)
      total.classList.toggle('invalid', excessive)
      if (excessive) {
        const warning = tr('scheduleLimit', { count: this.limit })
        total.textContent += ' · ' + warning
        error ||= warning
      }
      this._error.textContent = error
      this._error.hidden = !error
      this._find('.sp-copy').disabled = !!error || !occurrences(this._current).times.length
      this._find('.sp-accept').disabled = !!error || (copying && !this._destinations.size)
      this._confirm.disabled = !!error || !values.length || editing || copying
      this._renderSummary(rows, invalid, agenda)
      return { values, agenda }
    }

    _renderSummary(rows, invalid, agenda) {
      const list = this._find('.sp-preview')
      const previewOnly = this._ruleIndex !== null || !!this._destinations
      list.replaceChildren()
      for (const { day, times, excluded } of rows) {
        if (!times.length && !excluded.length && !this._agenda.get(day)?.times.includes('')) continue
        const row = document.createElement('div')
        row.className = 'sp-row'
        row.dataset.day = day
        row.classList.toggle('invalid', times.some(time => invalid.has(day + 'T' + time)))
        const edit = button(dateLabel(day, true), 'sp-link', () => {
          this._pickDay(day)
          this._collapse(true)
          this._find('.sp-date').focus()
        })
        edit.disabled = previewOnly
        const details = document.createElement('details')
        const summary = document.createElement('summary')
        const sample = times.length > 4 ? [...times.slice(0, 2), '…', times.at(-1)] : times
        const config = agenda.get(day)
        const simpleRule = !config.times.length && config.intervals.length === 1 && !excluded.length
        summary.textContent = simpleRule ? intervalLabel(config.intervals[0]) : sample.join(' · ') || tr('edit')
        details.append(summary)
        const chips = document.createElement('div')
        const showTimes = () => {
          if (chips.childElementCount) return
          for (const time of unique([...times, ...excluded])) {
            const removed = excluded.includes(time)
            if (previewOnly) {
              const label = document.createElement('span')
              label.textContent = time
              label.classList.toggle('excluded', removed)
              label.classList.toggle('invalid', invalid.has(day + 'T' + time))
              chips.append(label)
              continue
            }
            const chip = button(time + (removed ? ' +' : ' ×'), removed ? 'excluded' : '', () => {
              this._toggleOccurrence(day, time, removed)
            }, tr(removed ? 'addTime' : 'remove') + ' ' + time)
            chip.dataset.time = time
            chip.classList.toggle('invalid', invalid.has(day + 'T' + time))
            chips.append(chip)
          }
        }
        details.append(chips)
        details.open = this._expanded.has(day)
        if (details.open) showTimes()
        details.ontoggle = () => {
          if (!details.isConnected) return
          if (details.open) {
            this._expanded.add(day)
            showTimes()
          } else this._expanded.delete(day)
        }
        const count = document.createElement('small')
        count.textContent = sendCount(times.length)
        row.append(edit, details, count)
        list.append(row)
      }
      this._find('.sp-summary').hidden = !list.childElementCount || !!this.single
    }

    _toggleOccurrence(day, time, restore) {
      const config = this._agenda.get(day)
      config.times = config.times.filter(t => t !== time)
      for (const rule of config.intervals) {
        if (!expand(rule).includes(time)) continue
        rule.excluded = rule.excluded.filter(t => t !== time)
        if (!restore) rule.excluded.push(time)
      }
      this._auto = this._initial = false
      this._render()
      const row = this._find(`.sp-row[data-day="${day}"]`)
      const focus = row?.querySelector(`[data-time="${time}"]`) ?? row?.querySelector('summary') ?? this._find('.sp-date')
      focus.focus({ preventScroll: true })
    }

    _buildYears() {
      const today = todayDate().getUTCFullYear()
      const years = this.values.map(value => new Date(panelTime.timestamp(value)).getUTCFullYear())
        .filter(Number.isFinite)
      if (this._view) years.push(this._view.getUTCFullYear())
      const first = Math.min(today, ...years)
      const lastDefault = today + yearsAhead
      const selectedLast = years.length ? Math.max(...years) : today
      const last = selectedLast > lastDefault ? selectedLast + yearsAhead : lastDefault
      this._firstYear = first
      this._lastYear = last
      const digits = new Intl.NumberFormat(i18n.locale, { useGrouping: false })
      this._year.replaceChildren(...Array.from({ length: last - first + 1 }, (_, index) => {
        const year = first + index
        return new Option(digits.format(year), year)
      }))
    }

    _inRange(year) {
      return year >= this._firstYear && year <= this._lastYear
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
      const minDay = civil(this._min.slice(0, 10) || dayKey(today))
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
      if (sameDay(date, today)) {
        btn.classList.add('today')
        btn.setAttribute('aria-current', 'date')
      }
      const key = dayKey(date)
      const config = this._agenda.get(key)
      const count = config ? occurrences(config).times.length : 0
      if (count) btn.classList.add('scheduled')
      if (this._active === key) btn.classList.add('selected')
      if (this._destinations?.has(key)) btn.classList.add('destination')
      if (this._destinations && this._active === key) btn.setAttribute('aria-disabled', 'true')
      btn.setAttribute('aria-label', date.toLocaleDateString(i18n.locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }))
      if (count) btn.setAttribute('aria-description', sendCount(count))
      btn.setAttribute('aria-pressed', String(this._destinations ? this._destinations.has(key) : this._active === key))
      if (!btn.disabled) btn.addEventListener('click', () => this._pickDay(key))
      return btn
    }

    _focusable() {
      return this._days.querySelector('.sp-day.selected:not(:disabled)')
        || this._days.querySelector('.sp-day.today:not(:disabled)')
        || this._days.querySelector('.sp-day:not(:disabled)')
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
        const min = civil(this._min.slice(0, 10))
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

  }

  customElements.define('schedule-picker', SchedulePicker)
})()
