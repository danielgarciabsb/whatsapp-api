// Copyright (c) 2026 https://github.com/danielgarciabsb
// A preferência pertence ao painel. As janelas de envio têm fusos independentes.
const panelTime = (() => {
  const temporalAPI = () => window.Temporal ?? window.temporal.Temporal
  const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Lisbon'
  let selected = ''
  try {
    const saved = localStorage.getItem('whatsapp.timeZone')
    if (saved && /^[A-Za-z]/.test(saved)) {
      new Intl.DateTimeFormat('en', { timeZone: saved })
      selected = saved
    }
  } catch {}
  const zone = () => selected || browserZone()
  const at = ms => temporalAPI().Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone())
  const localInput = ms => at(ms).toPlainDateTime().toString({ smallestUnit: 'minute' })

  // Uma edição pode receber um instante ISO da API ou uma hora civil do calendário.
  function timestamp(value) {
    if (/(Z|[+-]\d\d:\d\d)$/i.test(value)) return Date.parse(value)
    try {
      const local = temporalAPI().PlainDateTime.from(value)
      const zoned = local.toZonedDateTime(zone())
      // Rejeitar horas inexistentes. Para horas repetidas, usar a primeira ocorrência.
      return zoned.toPlainDateTime().equals(local) ? zoned.epochMilliseconds : NaN
    } catch { return NaN }
  }

  function midnight(date, days = 0) {
    const day = temporalAPI().PlainDate.from(date).add({ days })
    return new Date(day.toZonedDateTime(zone()).epochMilliseconds).toISOString()
  }

  function todayPeriod() {
    const today = at(Date.now()).toPlainDate()
    return { from: midnight(today), until: midnight(today, 1) }
  }

  function init(select, onChange) {
    const zones = [...new Set(['UTC', browserZone(), zone(), 'Europe/Lisbon', 'America/Sao_Paulo',
      ...(Intl.supportedValuesOf?.('timeZone') ?? [])])].sort()
    const automatic = new Option('', '')
    const label = () => {
      automatic.text = tr('browserTime') + ' · ' + browserZone()
      select.title = selected || automatic.text
    }
    label()
    document.addEventListener('localechange', label)
    select.replaceChildren(automatic, ...zones.map(id => new Option(id, id)))
    select.value = selected
    select.onchange = () => {
      selected = select.value
      label()
      try {
        if (selected) localStorage.setItem('whatsapp.timeZone', selected)
        else localStorage.removeItem('whatsapp.timeZone')
      } catch {}
      onChange()
      notifyActionSuccess()
    }
    return zones
  }

  return { zone, localInput, timestamp, todayPeriod, midnight, init,
    label: () => tr(selected ? 'timeZone' : 'browserTime') + ' · ' + zone() }
})()
