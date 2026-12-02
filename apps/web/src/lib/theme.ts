export type ThemePreference = 'light' | 'dark' | 'system'

export const THEME_STORAGE_KEY = 'artha.theme'

export function getThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
  } catch { return 'system' }
}

export function applyTheme(preference: ThemePreference): 'light' | 'dark' {
  const resolved = preference === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : preference
  document.documentElement.classList.toggle('dark', resolved === 'dark')
  document.documentElement.dataset.theme = resolved
  document.documentElement.dataset.themePreference = preference
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#111412' : '#f5f7f2')
  return resolved
}

export function saveThemePreference(preference: ThemePreference): void {
  applyTheme(preference)
  try { localStorage.setItem(THEME_STORAGE_KEY, preference) }
  catch { /* The theme still works for this visit when browser storage is unavailable. */ }
}
