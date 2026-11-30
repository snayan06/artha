import { useSyncExternalStore } from 'react'

const changed = 'artha:money-assistant-permission'
// A failed browser-storage write must not leave an earlier 'on' value active on this page.
const denied = new Set<string>()

export function moneyConsentKey(owner: string | undefined, provider: string | undefined) {
  return owner?.trim() && provider?.trim()
    ? 'artha.money-assistant.consent.v1:' + encodeURIComponent(owner) + ':' + encodeURIComponent(provider.trim())
    : null
}

export function moneyConsentEnabled(key: string | null) {
  if (!key || denied.has(key)) return false
  try { return window.localStorage.getItem(key) === 'true' } catch { return false }
}

export function setMoneyConsent(key: string | null, on: boolean) {
  if (!key) return false
  denied.add(key)
  try {
    if (on) window.localStorage.setItem(key, 'true')
    else {
      try { window.localStorage.removeItem(key) } catch { window.localStorage.setItem(key, 'false') }
    }
    if (on && window.localStorage.getItem(key) !== 'true') return false
    denied.delete(key)
    return true
  } catch { return false }
  finally { window.dispatchEvent(new Event(changed)) }
}

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener(changed, notify)
  return () => { window.removeEventListener('storage', notify); window.removeEventListener(changed, notify) }
}

export function useMoneyConsent(key: string | null) {
  return useSyncExternalStore(subscribe, () => moneyConsentEnabled(key), () => false)
}
