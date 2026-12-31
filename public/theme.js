// Copyright (c) 2026 https://github.com/danielgarciabsb
// Aplicar a preferência antes da primeira pintura, incluindo no formulário de acesso.
{
  const system = matchMedia('(prefers-color-scheme: dark)')
  const root = document.documentElement
  let preference
  try {
    preference = localStorage.getItem('theme')
  } catch {
    // O navegador pode bloquear o armazenamento local.
  }

  function applyTheme() {
    const dark = preference ? preference === 'dark' : system.matches
    root.dataset.theme = dark ? 'dark' : 'light'
    const button = document.getElementById('theme-toggle')
    if (!button) return
    button.title = dark ? tr('switchToLightMode') : tr('switchToDarkMode')
    button.setAttribute('aria-label', button.title)
  }

  applyTheme()
  document.addEventListener('localechange', applyTheme)
  system.addEventListener('change', applyTheme)
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme()
    document.getElementById('theme-toggle').onclick = () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark'
      applyTheme()
      try {
        localStorage.setItem('theme', preference)
      } catch {
        // Manter a escolha durante esta sessão.
      }
      notifyActionSuccess()
    }
  })
}
