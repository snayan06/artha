import { ArrowLeft, ChevronDown, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { RecoveryExportPanel } from '../components/RecoveryPanel'
import { DriveBackupPanel } from '../components/DriveBackupPanel'
import { getAssistantStatus } from '../lib/api'
import { isDemoMode } from '../lib/auth'
import { AppLink, useRouter } from '../lib/router'
import type { AssistantRuntimeStatus, ManagedAccount } from '../types'
import { AccountManagementPanel } from '../components/AccountManagementPanel'
import { ChatPrivacyStatus } from '../components/AiRouteStatus'
import { UsagePrivacy } from '../components/UsagePrivacy'

type AssistantStatusState =
  | { phase: 'loading' }
  | { phase: 'ready'; value: AssistantRuntimeStatus }
  | { phase: 'unavailable' }

export function SettingsPage({ onAccountChanged,ownerId }: { onAccountChanged?: (account: ManagedAccount) => void; ownerId?:string }) {
  const {state}=useRouter()
  const openBalanceReview = new URLSearchParams(window.location.search).get('section') === 'balances'
    || Boolean(state && typeof state==='object' && 'openBalanceReview' in state && state.openBalanceReview===true)
  const [assistantStatus, setAssistantStatus] = useState<AssistantStatusState>({ phase: 'loading' })

  useEffect(() => {
    let active = true
    void getAssistantStatus()
      .then((status) => { if (active) setAssistantStatus({ phase: 'ready', value: status }) })
      .catch(() => { if (active) setAssistantStatus({ phase: 'unavailable' }) })
    return () => { active = false }
  }, [])

  const runtimeStatus = assistantStatus.phase === 'ready' ? assistantStatus.value : null
  const demoExperience = isDemoMode() || runtimeStatus?.isDemo === true
  const provider = assistantStatus.phase === 'loading'
    ? 'Checking configuration…'
    : assistantStatus.phase === 'unavailable'
      ? 'Unavailable — configuration could not be verified'
      : `${runtimeStatus?.provider === 'gemini' ? 'Gemini' : runtimeStatus?.provider}${runtimeStatus?.model ? ` · ${runtimeStatus.model}` : ''}${runtimeStatus?.available ? '' : ' (currently unavailable)'}`

  let statusTitle = 'Checking AI configuration…'
  let statusDetail = 'Artha is checking the server policy. No private-data claim is made until that check finishes.'
  if (assistantStatus.phase === 'unavailable') {
    statusTitle = 'AI configuration could not be verified.'
    statusDetail = 'Do not assume private financial text is blocked or enabled. Manual entry remains available; check again when the connection returns.'
  } else if (runtimeStatus && demoExperience) {
    statusTitle = runtimeStatus.available
      ? 'AI-assisted features are available for this sample-data experience.'
      : 'AI-assisted features are currently unavailable for this sample-data experience.'
    statusDetail = runtimeStatus.available
      ? 'Quick Add and Ask Artha use limited sample context. AI cannot write to the ledger; every transaction still requires confirmation.'
      : 'The sample ledger remains available, and manual entry does not require AI.'
  } else if (runtimeStatus?.personalDataEnabled) {
    statusTitle = runtimeStatus.available
      ? 'AI-assisted features are available for this account.'
      : 'AI-assisted features are configured but currently unavailable for this account.'
    statusDetail = runtimeStatus.available
      ? 'Quick Add and Ask Artha use limited, task-relevant context. AI cannot write to your ledger; every transaction still requires your confirmation.'
      : 'Manual entry remains available. Try AI-assisted features again after the provider connection recovers.'
  } else if (runtimeStatus) {
    statusTitle = 'Quick Add does not send your financial text to its AI provider.'
    statusDetail = 'Manual entry remains available. This protection is controlled by the server policy, not a browser switch.'
  }

  return (
    <div className="mx-auto max-w-3xl">
      <AppLink to="/" className="inline-flex min-h-11 items-center gap-2 rounded-xl pr-3 text-sm font-semibold text-[#66736d] tone-muted transition hover:text-moss-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Home</AppLink>
      <div className="mt-4 flex items-start gap-3"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-moss-100 text-moss-800"><Wallet className="h-6 w-6" aria-hidden="true" /></span><div><h1 className="font-display text-balance text-3xl font-bold tracking-[-0.05em] sm:text-4xl">Accounts &amp; settings</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#66746d] tone-muted">Add the accounts and cards you pay with. Use the balance in your bank app or the amount you owe on each credit card. You can add more later.</p></div></div>
      <AccountManagementPanel onAccountChanged={onAccountChanged} initialBalanceReview={openBalanceReview} />
      <div className="mt-7"><RecoveryExportPanel /></div>
      <DriveBackupPanel />
      <div className="mt-5 rounded-2xl border border-line bg-white p-4 text-xs leading-5 text-[#66746d] tone-muted dark:border-night-border dark:bg-night-surface"><strong className="text-ink">Important:</strong> keep the backup file and its passphrase in separate safe places. The encryption happens on this device; Artha never sends the passphrase to its server.</div>
      <details className="group mt-5 rounded-2xl border border-line bg-white text-sm text-[#66746d] tone-muted dark:border-night-border dark:bg-night-surface">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-4 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block font-semibold text-ink">Privacy &amp; AI</span>
            <span className="mt-0.5 block text-xs">How Artha uses AI and analytics</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <div className="space-y-3 border-t border-line px-4 pb-4 pt-4 leading-6 dark:border-night-border">
          <ChatPrivacyStatus ownerId={ownerId} />
          <div>
            <p className="font-semibold text-ink">Quick Add and legacy Ask Artha</p>
            <p className="font-semibold text-ink">{statusTitle}</p>
            <p className="mt-1">{statusDetail}</p>
          </div>
          <p>Provider: {provider}, configured server-side.</p>
          {runtimeStatus?.provider==='gemini' && <p>Quick Add’s Gemini requests use <code>store=false</code>. This does not describe Money Chat or guarantee provider retention.</p>}
          <p>Vercel analytics receives no financial text, amounts, emails, account or member names, or assistant questions.</p>
          <UsagePrivacy />
        </div>
      </details>
    </div>
  )
}
