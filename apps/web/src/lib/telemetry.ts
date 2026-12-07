import { usageAllowed } from './productUsage'

const publicRoutes = new Set(['/','/transactions','/shared','/assistant','/add','/settings','/money','/money/dashboard','/dashboard'])

export function sanitizeTelemetryEvent<T extends { url: string }>(event: T): T | null {
  if (!usageAllowed()) return null
  try {
    const url = new URL(event.url, window.location.origin)
    if (url.origin !== window.location.origin || !publicRoutes.has(url.pathname) || url.username || url.password) return null
    url.search = ''
    url.hash = ''
    return { ...event, url: url.toString() }
  } catch {
    return null
  }
}
