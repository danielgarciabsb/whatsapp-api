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
    const option = document.querySelector('#message-locale option[value=""]')
    if (option) option.textContent = text('interfaceLanguage') + ' · ' + current().label
  }
  function options(select) {
    for (const code of codes) select.add(new Option(catalogs[code].label, code))
  }
  apply()
  return { get locale() { return locale }, text, plural, number, bind, options, error,
    init() {
      const select = document.querySelector('#language')
      options(select)
      select.value = locale
      bind(document.body)
      select.onchange = () => {
        if (!codes.includes(select.value)) return
        locale = select.value
        try { localStorage.setItem('locale', locale) } catch {}
        apply()
        document.dispatchEvent(new Event('localechange'))
      }
    }
  }
})()
const tr = i18n.text
