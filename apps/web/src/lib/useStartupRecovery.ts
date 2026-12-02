import { useCallback, useEffect, useRef } from 'react'

const delays = [3_000, 10_000, 30_000, 60_000]

// Only setup/ledger reads are passed here. A recovered connection must never replay a save.
export function useStartupRecovery(phase: 'setup' | 'ledger' | null, reconnect: boolean, busy: boolean, read: () => Promise<void>) {
  const attempts = useRef(0)
  const last = useRef(-Infinity)
  const running = useRef(false)
  const retry = useCallback(async () => {
    if (!phase || busy || running.current) return
    running.current = true
    last.current = Date.now()
    try { await read() }
    finally { running.current = false }
  }, [busy, phase, read])

  useEffect(() => {
    if (!phase && !busy) { attempts.current = 0; last.current = -Infinity }
    if (!phase || !reconnect || busy) return
    const visible = () => document.visibilityState !== 'hidden'
    const canTry = () => visible() && navigator.onLine !== false
    const wake = () => {
      if (!canTry() || running.current || Date.now() - last.current < 1500) return
      attempts.current += 1
      void retry()
    }
    let timer: number | undefined
    const schedule = () => {
      window.clearTimeout(timer)
      if (!canTry()) return
      timer = window.setTimeout(wake, delays[Math.min(attempts.current, delays.length - 1)])
    }
    const resume = () => { wake(); schedule() }
    schedule()
    window.addEventListener('online', resume)
    window.addEventListener('offline', schedule)
    window.addEventListener('pageshow', resume)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', schedule)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [busy, phase, reconnect, retry])
  return retry
}
