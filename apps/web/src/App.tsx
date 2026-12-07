/* eslint-disable react-refresh/only-export-components */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react'
import { Shell } from './components/Shell'
import { demoDashboard, demoTransactions } from './data/demo'
import { ApiError, bootstrapDemo, confirmDraft, createSettlement, getCaptureContext, getDashboard, getMembers, getTransactionById, getTransactions, getUserProfile, isOnboardingComplete, setupOnboarding, updateTransaction, voidTransaction } from './lib/api'
import type { LedgerCursor } from './lib/api'
import { isDemoMode, useAuth } from './lib/auth'
import { useRouter } from './lib/router'
import { HomePage } from './pages/HomePage'
import { OnboardingPage } from './pages/OnboardingPage'
import { LoginPage, SessionLoadingPage, SessionRecoveryPage } from './pages/LoginPage'
import { useStartupRecovery } from './lib/useStartupRecovery'
import { indiaTimestamp } from './lib/indiaTimestamp'
import { QuickAddPage } from './pages/QuickAddPage'
import { SharedPage } from './pages/SharedPage'
import { TransactionsPage } from './pages/TransactionsPage'
import { AssistantPage } from './pages/AssistantPage'
import { SettingsPage } from './pages/SettingsPage'
import type { AccountSetupInput, CaptureCategory, Dashboard, EntityId, LedgerAccount, ManagedAccount, Transaction, TransactionDraft, UserProfile } from './types'

const SETUP_KEY = 'artha.setup.complete'
const MoneyChat = lazy(() => import('./pages/MoneyChatPage').then(m => ({ default: m.MoneyChatPage })))
const MonthlyReviewPage = lazy(() => import('./pages/MonthlyReviewPage'))
const PROFILE_KEY = 'artha.profile'
const defaultProfile: UserProfile = { displayName: 'You', householdName: 'My household', members: [], isDemo: false }
const emptyDashboard: Dashboard = {
  availablePaise: 0,
  incomePaise: 0,
  spendPaise: 0,
  sharedBalancePaise: 0,
  memberBalances: [],
  monthly: [],
  recentTransactions: []
}

export function applyConfirmedTransaction(current: Dashboard, transaction: Transaction): Dashboard {
  const sharedDeltaPaise = transaction.memberSplits.reduce((sum, split) => sum + split.amountPaise, 0)
  const occurredAt = new Date(`${transaction.occurredAt}T12:00:00`)
  const transactionMonth = Number.isNaN(occurredAt.getTime())
    ? null
    : new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(occurredAt)

  return {
    ...current,
    availablePaise: current.availablePaise + (transaction.kind === 'transfer' ? 0 : transaction.kind === 'credit' ? transaction.amountPaise : -transaction.amountPaise),
    incomePaise: current.incomePaise + (transaction.kind === 'credit' ? transaction.amountPaise : 0),
    spendPaise: current.spendPaise + (transaction.kind === 'debit' ? transaction.personalSharePaise : 0),
    sharedBalancePaise: current.sharedBalancePaise + sharedDeltaPaise,
    memberBalances: current.memberBalances.map((balance) => {
      const memberDeltaPaise = transaction.memberSplits
        .filter((split) => split.memberId === balance.id)
        .reduce((sum, split) => sum + split.amountPaise, 0)
      const balancePaise = balance.balancePaise + memberDeltaPaise
      return {
        ...balance,
        balancePaise,
        status: balancePaise > 0 ? 'owes you' : balancePaise < 0 ? 'you owe' : 'settled'
      }
    }),
    monthly: current.monthly.map((point) => point.month === transactionMonth ? {
      ...point,
      incomePaise: point.incomePaise + (transaction.kind === 'credit' ? transaction.amountPaise : 0),
      spendPaise: point.spendPaise + (transaction.kind === 'debit' ? transaction.personalSharePaise : 0)
    } : point),
    recentTransactions: [transaction, ...current.recentTransactions].slice(0, 4)
  }
}

export type LedgerLoadIssue = {
  checkedAt: string
  phase: 'setup' | 'ledger'
  code?: number
  reconnect?: boolean
  title: string
  message: string
  retryLabel: string
  signOutLabel: string
}

export function ledgerLoadIssue(error: unknown, phase: 'setup' | 'ledger'): LedgerLoadIssue {
  const check = { phase, checkedAt: new Date().toISOString(), code: error instanceof ApiError ? error.status : undefined }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return {
        ...check,
        title: 'Your session needs refreshing',
        message: 'Your ledger is safe, but this sign-in is no longer valid. Sign in again to continue.',
        retryLabel: 'Try session again',
        signOutLabel: 'Sign in again'
      }
    }
    if (error.status === 403) {
      return {
        ...check,
        title: 'This ledger is not available to this account',
        message: 'Artha could not verify access to this household. Sign in with the account that owns it.',
        retryLabel: 'Check again',
        signOutLabel: 'Use another account'
      }
    }
    if (error.status === 404 || error.status === 501) {
      return {
        ...check,
        title: 'Artha is finishing an update',
        message: 'A ledger service is not ready yet. Your data is safe and no demo balances are being shown.',
        retryLabel: 'Try again',
        signOutLabel: 'Sign out'
      }
    }
    if ([408, 429, 502, 503, 504].includes(error.status)) {
      return {
        ...check,
        reconnect: error.status !== 429,
        title: 'Artha is taking longer than expected',
        message: error.status === 429
          ? 'Too many requests reached Artha. Your data is safe. Wait a moment before trying again.'
          : 'We couldn’t finish opening your ledger. Your data is safe. We’ll try again automatically when this page is open.',
        retryLabel: 'Retry connection',
        signOutLabel: 'Sign out'
      }
    }
  }

  return {
    ...check,
    title: phase === 'setup' ? 'We could not verify your setup' : 'Your ledger is temporarily unavailable',
    message: phase === 'setup'
      ? 'Artha could not verify your household setup. No setup changes were made. Check the connection and try again.'
      : 'Artha could not load your ledger. No demo balances are being shown. Check the connection and try again.',
    retryLabel: 'Try again',
    signOutLabel: 'Sign out'
  }
}

function loadProfile(profileKey: string): UserProfile {
  try {
    const parsed = JSON.parse(localStorage.getItem(profileKey) ?? '{}') as Partial<UserProfile>
    return {
      displayName: parsed.displayName?.trim() || defaultProfile.displayName,
      householdName: parsed.householdName?.trim() || defaultProfile.householdName,
      members: Array.isArray(parsed.members) ? parsed.members.filter((member) => member && typeof member.id === 'string' && typeof member.name === 'string') : [],
      isDemo: parsed.isDemo === true
    }
  } catch {
    return defaultProfile
  }
}

export function isDemoExperience(localDemo: boolean, profile: UserProfile): boolean {
  return localDemo || profile.isDemo
}

export function moneyWorkspaceDestination(path: string, signedIn: boolean, localDemo: boolean, homeFlag?: string): '/money' | '/money/dashboard' | null {
  if (!signedIn || localDemo) return null
  if (path === '/money' || path === '/money/dashboard') return path
  // Render bookmarks in place: keep browser history, query strings and handoffs,
  // without redirecting on mount or adding a duplicate Back entry.
  if (homeFlag !== undefined && homeFlag !== 'true') return null
  if (path === '/dashboard') return '/money/dashboard'
  if (path === '/' || path === '/assistant') return '/money'
  return null
}

function persistSetup(profile: UserProfile, profileKey: string, setupKey: string) {
  localStorage.setItem(profileKey, JSON.stringify(profile))
  localStorage.setItem(setupKey, 'true')
}

export default function App() {
  const auth = useAuth()
  if (auth.status === 'loading') return <SessionLoadingPage />
  if (auth.status === 'session_unavailable') return <SessionRecoveryPage onRetry={auth.retrySession} />
  if (auth.status === 'unauthenticated' || auth.status === 'error') {
    return <LoginPage configurationError={auth.status === 'error' ? auth.error : null} recovery={auth.recovery} onSendCode={auth.sendEmailCode} onVerifyCode={auth.verifyEmailCode} onPasswordSignIn={auth.signInWithPassword} />
  }
  const userKey = auth.user?.id
  return <LedgerApp key={userKey ?? 'demo'} userKey={userKey} userEmail={auth.user?.email} onSignOut={auth.status === 'authenticated' ? auth.signOut : undefined} />
}

function LedgerApp({ userKey, userEmail, onSignOut }: { userKey?: string; userEmail?: string; onSignOut?: () => Promise<void> }) {
  const { path, state, navigate } = useRouter()
  const localDemo = isDemoMode()
  const setupKey = userKey ? `${SETUP_KEY}.${userKey}` : SETUP_KEY
  const profileKey = userKey ? `${PROFILE_KEY}.${userKey}` : PROFILE_KEY
  const [setupComplete, setSetupComplete] = useState(() => {
    try { return localDemo && localStorage.getItem(setupKey) === 'true' }
    catch { return false }
  })
  const [checkingSetup, setCheckingSetup] = useState(!localDemo)
  const [setupIssue, setSetupIssue] = useState<LedgerLoadIssue | null>(null)
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile(profileKey))
  const [dashboard, setDashboard] = useState<Dashboard>(() => localDemo ? demoDashboard : emptyDashboard)
  const [transactions, setTransactions] = useState<Transaction[]>(() => localDemo ? demoTransactions : [])
  const [transactionCursor, setTransactionCursor] = useState<LedgerCursor | null>(null)
  const [accounts, setAccounts] = useState<LedgerAccount[]>([])
  const [categories, setCategories] = useState<CaptureCategory[]>([])
  const homeFlag = import.meta.env.VITE_MONEY_CHAT_ENABLED
  const moneyDestination = moneyWorkspaceDestination(path, Boolean(userKey), localDemo, homeFlag)
  const legacyHome = !moneyDestination && ['/', '/dashboard', '/money', '/money/dashboard'].includes(path)
  // The local demo can confirm in memory; keep its full fixture ledger loaded.
  const needsSummary = localDemo || legacyHome || path === '/shared'
  const needsActivity = localDemo || path === '/transactions' || path === '/shared'
  type Read = 'context' | 'summary' | 'activity'
  const requiredReads = useMemo(() => {
    const required: Read[] = ['context']
    if (needsSummary) required.push('summary')
    if (needsActivity) required.push('activity')
    return required
  }, [needsSummary, needsActivity])
  const [readState, setReadState] = useState<Partial<Record<Read, true | LedgerLoadIssue>>>({})
  // This component is keyed by the owner. Promise identity also fences late
  // reads after a write invalidates an older report or the owner signs out.
  const requests = useRef<Partial<Record<Read, Promise<void>>>>({})
  const setupAttempt = useRef<symbol | null>(null)
  const ledgerIssue = requiredReads.map(key => readState[key]).find((value): value is LedgerLoadIssue => typeof value === 'object') ?? null
  const loadingLedger = setupComplete && !checkingSetup && !setupIssue && !ledgerIssue && requiredReads.some(key => !readState[key])

  const cacheProfile = useCallback((next: UserProfile, rememberSetup = false) => {
    try {
      if (rememberSetup) persistSetup(next, profileKey, setupKey)
      else localStorage.setItem(profileKey, JSON.stringify(next))
    } catch {
      // A full or restricted browser cache does not undo successful server verification or setup.
    }
  }, [profileKey, setupKey])

  const checkSetup = useCallback(async () => {
    const attempt = Symbol()
    setupAttempt.current = attempt
    setCheckingSetup(true)
    setSetupIssue(null)
    try {
      const complete = await isOnboardingComplete()
      if (attempt !== setupAttempt.current) return
      if (complete) {
        const serverProfile = await getUserProfile()
        if (attempt !== setupAttempt.current) return
        setProfile(serverProfile)
        cacheProfile(serverProfile)
      }
      setSetupComplete(complete)
    } catch (error) {
      if (attempt === setupAttempt.current) setSetupIssue(ledgerLoadIssue(error, 'setup'))
    } finally {
      if (attempt === setupAttempt.current) setCheckingSetup(false)
    }
  }, [cacheProfile])

  const readLedger = useCallback((key: Read): Promise<void> => {
    const cached = requests.current[key]
    if (cached) return cached
    setReadState(current => current[key] ? { ...current, [key]: undefined } : current)
    async function fetchData() {
      if (key === 'context') {
        const context = await getCaptureContext()
        return () => { setAccounts(context.accounts); setCategories(context.categories) }
      }
      if (key === 'summary') {
        const { data } = await getDashboard()
        return () => setDashboard(data)
      }
      const { data, nextCursor } = await getTransactions()
      return () => { setTransactions(data); setTransactionCursor(nextCursor ?? null) }
    }
    const request = fetchData().then(commit => {
      if (requests.current[key] !== request) return
      commit()
      setReadState(current => ({ ...current, [key]: true }))
    }, error => {
      if (requests.current[key] !== request) return
      delete requests.current[key]
      setReadState(current => ({ ...current, [key]: ledgerLoadIssue(error, 'ledger') }))
    })
    requests.current[key] = request
    return request
  }, [])

  const refreshLedger = useCallback(async () => {
    await Promise.all(requiredReads.map(readLedger))
  }, [readLedger, requiredReads])

  const invalidateReports = useCallback(() => {
    delete requests.current.summary
    delete requests.current.activity
    setReadState(current => ({ context: current.context }))
  }, [])

  useEffect(() => {
    if (!checkingSetup && setupComplete && !setupIssue) {
      for (const key of requiredReads) if (!readState[key]) void readLedger(key)
    }
  }, [checkingSetup, setupComplete, setupIssue, requiredReads, readLedger, readState])

  useEffect(() => {
    if (!localDemo) void checkSetup()
    return () => { setupAttempt.current = null; requests.current = {} }
  }, [checkSetup, localDemo])

  async function finishSetup(accounts: AccountSetupInput[], nextProfile: UserProfile) {
    const attempt = setupAttempt.current
    const savedMembers = await setupOnboarding(
      accounts,
      nextProfile.members.map(({ name }) => ({ name })),
      nextProfile.displayName,
      nextProfile.householdName
    )
    if (setupAttempt.current !== attempt) return
    const savedProfile = { ...nextProfile, members: savedMembers }
    cacheProfile(savedProfile, true)
    setProfile(savedProfile)
    setSetupComplete(true)
  }

  async function exploreDemo(nextProfile: UserProfile) {
    await bootstrapDemo()
    const demoMembers = await getMembers().catch(() => nextProfile.members)
    const demoProfile = { ...nextProfile, members: demoMembers }
    cacheProfile(demoProfile, true)
    setProfile(demoProfile)
    setSetupComplete(true)
  }

  async function addTransaction(draft: TransactionDraft, idempotencyKey?: string): Promise<Transaction> {
    const transaction = await confirmDraft(draft, idempotencyKey)
    if (localDemo) {
      setTransactions((current) => [transaction, ...current])
      setDashboard((current) => applyConfirmedTransaction(current, transaction))
    } else {
      invalidateReports()
    }
    return transaction
  }

  async function correctTransaction(id: string, draft: TransactionDraft, reason: string) {
    await updateTransaction(id, draft, reason, crypto.randomUUID())
    invalidateReports()
  }

  async function removeTransaction(id: string, reason: string) {
    await voidTransaction(id, reason, crypto.randomUUID())
    invalidateReports()
  }

  async function searchTransactions(query: string) {
    return (await getTransactions(query)).data
  }

  async function loadMoreTransactions() {
    if (!transactionCursor) return
    const activity = requests.current.activity
    const response = await getTransactions('', transactionCursor)
    if (!activity || activity !== requests.current.activity) return
    setTransactions((current) => {
      const seen = new Set(current.map((transaction) => transaction.id))
      return [...current, ...response.data.filter((transaction) => !seen.has(transaction.id))]
    })
    setTransactionCursor(response.nextCursor ?? null)
  }

  async function settleBalance(input: { memberId: EntityId; accountId: EntityId; amountPaise: number; settledAt: string; note: string }) {
    await createSettlement(input, crypto.randomUUID())
    invalidateReports()
  }

  function accountChanged(account: ManagedAccount) {
    setAccounts(current => {
      const remaining = current.filter(a => String(a.id) !== String(account.id))
      return account.isArchived ? remaining : [...remaining, {id:account.id,kind:account.kind,name:account.name}]
    })
    if (!localDemo) invalidateReports()
  }

  const retryStartup = useStartupRecovery(
    setupIssue ? 'setup' : ledgerIssue ? 'ledger' : null,
    Boolean((setupIssue ?? ledgerIssue)?.reconnect),
    checkingSetup || (!setupIssue && loadingLedger),
    setupIssue ? checkSetup : refreshLedger
  )
  if (checkingSetup) return <SessionLoadingPage />
  if (setupIssue) return <LedgerLoadError issue={setupIssue} onRetry={retryStartup} onSignOut={onSignOut} />
  if (!setupComplete) return <OnboardingPage ownerId={userKey} onSave={finishSetup} onExploreDemo={exploreDemo} onRestored={checkSetup} allowDemo={localDemo} />
  if (loadingLedger) return <SessionLoadingPage />
  if (ledgerIssue) return <LedgerLoadError issue={ledgerIssue} onRetry={retryStartup} onSignOut={onSignOut} />

  const demoMode = isDemoExperience(localDemo, profile)
  const privateNavigation = Boolean(moneyDestination || moneyWorkspaceDestination('/', Boolean(userKey), localDemo, homeFlag))
  const handoffQuestion = path === '/assistant' ? (state as { initialQuestion?: unknown } | null)?.initialQuestion : null
  let page = <HomePage dashboard={dashboard} demoMode={demoMode} profile={profile} />
  if (moneyDestination) page = <Suspense fallback={<p role="status">Opening your money workspace…</p>}><MoneyChat
    key={userKey} ownerId={userKey} dashboard={moneyDestination === '/money/dashboard'} initialQuestion={typeof handoffQuestion === 'string' ? handoffQuestion.trim().slice(0, 1000) : undefined} members={profile.members} context={{ accounts: accounts.flatMap(a => a.id == null ? [] : [{...a, id:a.id}]), categories }}
    onAccountChanged={accountChanged} onConfirmed={invalidateReports} /></Suspense>
  if (path === '/transactions') page = (
    <TransactionsPage
      transactions={transactions}
      demoMode={demoMode}
      selectedTransactionId={(state as { selectedTransactionId?: string } | null)?.selectedTransactionId}
      accounts={accounts}
      categories={categories}
      onSearch={searchTransactions}
      onFetchById={getTransactionById}
      hasMore={transactionCursor !== null}
      onLoadMore={loadMoreTransactions}
      onUpdate={correctTransaction}
      onVoid={removeTransaction}
    />
  )
  if (path === '/shared') page = <SharedPage transactions={transactions} sharedBalancePaise={dashboard.sharedBalancePaise} memberBalances={dashboard.memberBalances} demoMode={demoMode} profile={profile} accounts={accounts} onSettle={settleBalance} onAdd={()=>navigate('/add',{manual:true})} />
  if (path === '/add') page = <QuickAddPage onConfirm={addTransaction} members={profile.members} onAccountChanged={accountChanged} />
  if (path === '/assistant' && !moneyDestination) page = <AssistantPage initialHandoff={state as { initialQuestion?: string; handoffId?: string } | null} onOpenTransaction={(id) => navigate('/transactions', { selectedTransactionId: id })} />
  if (path === '/settings') page = <SettingsPage ownerId={userKey} onAccountChanged={accountChanged} />
  if (path === '/money/review' && userKey && !localDemo) page = <Suspense fallback={<p role="status">Opening your monthly review…</p>}>
    <MonthlyReviewPage key={userKey} initialMonth={(state as {month?:string} | null)?.month} />
  </Suspense>

  return <Shell moneyWorkspace={Boolean(moneyDestination)} privateNavigation={privateNavigation} userEmail={userEmail} onSignOut={onSignOut}>{page}</Shell>
}

export function LedgerLoadError({ issue, onRetry, onSignOut }: { issue: LedgerLoadIssue; onRetry: () => Promise<void>; onSignOut?: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    if (retrying) return
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <main className="safe-page grid min-h-[100svh] place-items-center bg-canvas py-6 text-ink">
      <div className="w-full max-w-md rounded-[28px] border border-line bg-white p-5 text-left shadow-sm sm:p-8 dark:bg-night-surface">
        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300" aria-hidden="true">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <p className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-[#718078] tone-muted">Nothing was changed</p>
        <h1 className="mt-2 text-balance font-display text-2xl font-bold leading-tight sm:text-3xl">{issue.title}</h1>
        <p role="alert" aria-live="polite" className="mt-3 break-words text-sm leading-6 text-[#617068] tone-muted sm:text-base">{issue.message}</p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button disabled={retrying} onClick={() => void retry()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-moss-900 px-5 text-sm font-semibold text-white transition hover:bg-moss-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-70 dark:bg-[#27604e] dark:hover:bg-[#31745f]">
            <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
            {retrying ? 'Trying again…' : issue.retryLabel}
          </button>
          {onSignOut && <button onClick={() => void onSignOut()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-white px-5 text-sm font-semibold transition hover:border-moss-300 hover:bg-moss-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 focus-visible:ring-offset-2 dark:bg-night-surface dark:hover:bg-night-raised"><LogOut className="h-4 w-4" aria-hidden="true" />{issue.signOutLabel}</button>}
        </div>
        {issue.reconnect && <p className="mt-5 text-xs leading-5 text-[#617068] tone-muted">You don’t need to sign out. You can also retry now.</p>}
        <details className="mt-3 text-sm text-[#617068] tone-muted"><summary className="min-h-11 cursor-pointer py-3">Connection details</summary>
          <p>Last checked: <time dateTime={issue.checkedAt}>{indiaTimestamp(issue.checkedAt)?.full}</time></p>
          <p>{issue.phase === 'setup' ? 'Opening your account' : 'Loading your ledger'}{issue.code ? ' · '+issue.code : ''}</p>
        </details>
      </div>
    </main>
  )
}
