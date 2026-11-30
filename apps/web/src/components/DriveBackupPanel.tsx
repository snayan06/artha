import { useState } from 'react'
import { request } from '../lib/api'

type State = { configured:boolean; enabled:boolean; last_success?:string; last_result?:string }
export function DriveBackupPanel() {
  const [status,setStatus] = useState<State | null>(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function update(enable?:boolean) {
    setBusy(true); setError('')
    try {
      setStatus(await request<State>('/api/v1/backups/drive',enable === undefined ? undefined :
        {method:'PUT', body:JSON.stringify({enabled:enable})}))
    } catch { setError('Could not verify the backup status. Your existing files have not been removed.') }
    finally { setBusy(false) }
  }
  return <details className="mt-5 rounded-2xl border border-line p-4 text-sm" onToggle={e => {
    if (e.currentTarget.open && !status && !busy) void update()
  }}>
    <summary className="cursor-pointer font-semibold">Daily encrypted backup</summary>
    <p className="my-3">Archive keeps older messages in Artha. A backup is a separate recovery file in your Google Drive.</p>
    {status && <div aria-live="polite">
      <p>{status.enabled ? 'Daily backup enabled.' : status.configured ? 'Drive is connected. Backups are off.' : 'Drive is not connected for this account. You can still download an encrypted backup above.'}</p>
      {status.last_success && <p>Last verified upload: {new Date(status.last_success).toLocaleString()}</p>}
      {status.enabled && !status.last_success && <p>No upload has been verified yet.</p>}
      {status.last_result === 'failed' && <p>Latest backup failed. Keep your previous copy and check Drive access and available space.</p>}
      {(status.configured || status.enabled) && <button className="mt-2 min-h-11 font-semibold underline" disabled={busy} onClick={() => void update(!status.enabled)}>{status.enabled ? 'Stop future backups' : 'Enable daily backups'}</button>}
    </div>}
    {busy && <p role="status">Checking…</p>}
    {error && <p role="alert">{error} <button onClick={() => void update()}>Try again</button></p>}
  </details>
}
