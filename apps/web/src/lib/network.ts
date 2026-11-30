import { createContext, useCallback, useEffect, useRef, useState } from 'react'

type Connection = 'online' | 'checking' | 'unreachable'
export const ConnectionContext = createContext<Connection>('online')

// A network flag can be stale after sleep, a VPN change, or a restored tab.
// Verify it with the public Artha health endpoint, never a ledger request.
async function canReachArtha(base: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/health`, {
      method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return false
    const body = await response.json()
    return body?.status === 'ok' && (body.version === 'v1-production' || body.version === 'v1')
  } catch {
    return false
  }
}

export function useOnlineStatus() {
  const [connection, setConnection] = useState<Connection>(() => navigator.onLine === false ? 'checking' : 'online')
  const pending = useRef<AbortController | null>(null)
  const cancel = useCallback(() => {
    pending.current?.abort()
    pending.current = null
  }, [])

  const check = useCallback((hint: boolean, showWarning = false) => {
    if (hint) {
      cancel()
      setConnection('online')
      return
    }
    const base = import.meta.env.VITE_API_URL
    if (!base) {
      setConnection('unreachable')
      return
    }
    if (pending.current) return
    const probe = new AbortController()
    pending.current = probe
    // Do not flash the banner on every focus after a successful verification.
    setConnection(previous => previous === 'online' && !showWarning ? previous : 'checking')
    const timer = window.setTimeout(() => {
      if (pending.current !== probe) return
      cancel()
      setConnection('unreachable')
    }, 4000)
    probe.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    void canReachArtha(base, probe.signal).then(reachable => {
      window.clearTimeout(timer)
      if (pending.current !== probe) return
      pending.current = null
      setConnection(reachable ? 'online' : 'unreachable')
    })
  }, [cancel])

  const recheck = useCallback(() => check(navigator.onLine !== false), [check])
  useEffect(() => {
    const online = () => check(true)
    const offline = () => check(false, true)
    const visible = () => { if (document.visibilityState === 'visible') recheck() }
    recheck()
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    window.addEventListener('focus', recheck)
    window.addEventListener('pageshow', recheck)
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancel()
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('focus', recheck)
      window.removeEventListener('pageshow', recheck)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [cancel, check, recheck])

  return { connection, recheck }
}
