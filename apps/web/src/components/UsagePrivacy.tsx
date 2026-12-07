import { useEffect, useState } from 'react'
import { browserPrivacySignal, setUsageAllowed, usageAllowed } from '../lib/productUsage'

export function UsagePrivacy() {
  const [allowed, setAllowed] = useState(usageAllowed)
  const locked = browserPrivacySignal()
  useEffect(() => {
    const sync = () => setAllowed(usageAllowed())
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return <div>
    <label className="flex min-h-11 items-center gap-3 font-semibold text-ink">
      <input type="checkbox" checked={allowed} disabled={locked} aria-describedby="usage-explanation"
        onChange={e => {setUsageAllowed(e.currentTarget.checked); setAllowed(usageAllowed())}} />
      Share usage counts from this browser
    </label>
    <p id="usage-explanation">Help improve Artha by counting actions like preparing a draft or opening a filter. The counts are grouped by day, never by person. They include no messages, screenshots, amounts or account details. Turning this off also stops site analytics and performance reporting from this browser.</p>
    {locked && <p>Your browser’s privacy signal has switched this off.</p>}
  </div>
}
