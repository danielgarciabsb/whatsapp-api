// Only bind text from the application's HTML templates, before any user data is inserted.
const i18n = (() => {
  const catalogs = window.catalogs
  const base = catalogs['pt-PT']
  const codes = Object.keys(catalogs)
  function preferred() {
    try {
      const saved = localStorage.getItem('locale')
      if (codes.includes(saved)) return saved
    } catch {}
    for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      try {
        const { baseName, language } = new Intl.Locale(tag)
        if (codes.includes(baseName)) return baseName
        if (language === 'pt') return 'pt-PT'
        const match = codes.find(code => code.split('-')[0] === language)
        if (match) return match
      } catch {}
    }
    return 'pt-PT'
  }
  let locale = preferred()
  const current = () => catalogs[locale]
  const number = value => new Intl.NumberFormat(locale, { useGrouping: false }).format(value)
  function text(key, params = {}) {
    const value = current().ui[key] ?? base.ui[key] ?? key
    return value.replace(/\{(\w+)\}/g, (original, name) => {
      if (!Object.hasOwn(params, name)) return original
      return typeof params[name] === 'number' ? number(params[name]) : params[name]
    })
  }
  function plural(key, count) {
    const form = new Intl.PluralRules(locale).select(count)
    const variant = key + form[0].toUpperCase() + form.slice(1)
    return text(Object.hasOwn(current().ui, variant) ? variant : key + 'Other', { count })
  }
  const keys = new Map(Object.entries(base.ui).map(([key, value]) => [value, key]))
  function error({ error, errorKey, params }) {
    // As falhas guardadas no histórico contêm apenas o texto original da API.
    const blocked = /^O (destinatário|grupo|canal) ([\s\S]+) foi bloqueado\.$/.exec(error)
    if (blocked) {
      const key = { destinatário: 'recipientBlocked', grupo: 'groupBlocked', canal: 'channelBlocked' }[blocked[1]]
      return text(key, { name: blocked[2] })
    }
    if (errorKey === 'recipientBlocked' && params?.count > 1) return text('multipleRecipientsBlocked', params)
    if (errorKey === 'recipientBlocked' && !params?.name && !params?.count) return text('chatSendBlocked')
    const key = errorKey ?? keys.get(error)
    return key ? text(key, params) + (params?.detail ?? '') : error
  }
  const bindings = []
  function bind(root) {
    const offset = bindings.length
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.data.trim()
        const key = keys.get(value)
        if (!key) continue
        const original = node.data
        bindings.push(() => { node.data = original.replace(value, () => text(key)) })
      } else {
        if (node.content instanceof DocumentFragment) bind(node.content)
        for (const attribute of ['placeholder', 'title', 'aria-label', 'alt']) {
          const key = keys.get(node.getAttribute(attribute))
          if (key) bindings.push(() => node.setAttribute(attribute, text(key)))
        }
      }
    }
    apply(offset)
  }
  function apply(offset = 0) {
    document.documentElement.lang = locale
    document.documentElement.dir = current().dir ?? 'ltr'
    for (const update of bindings.slice(offset)) update()
    const help = document.querySelector('[data-reserved]')
    if (help) {
      const token = '{' + (current().fields.nome ?? base.fields.nome).name + '}'
      help.textContent = text('reservedHelp', { token, escaped: '{' + token + '}' })
    }
    const phoneRule = document.querySelector('[data-phone-rule]')
    if (phoneRule) phoneRule.textContent = text('use8To15DigitsIncludingThe')
  }
  function options(select) {
    for (const code of codes) select.add(new Option(catalogs[code].label, code))
  }
  apply()
  return { get locale() { return locale }, text, plural, number, bind, error,
    chatText: key => current().chat?.[key] ?? base.chat[key] ?? key,
    initLanguage(select) {
      options(select)
      select.value = locale
      select.onchange = () => {
        if (!codes.includes(select.value) || select.value === locale) return
        locale = select.value
        try { localStorage.setItem('locale', locale) } catch {}
        apply()
        document.dispatchEvent(new Event('localechange'))
        notifyActionSuccess()
      }
    }
  }
})()
const tr = i18n.text
