import { CalendarDays, Search, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { TransactionRow } from '../components/TransactionRow'
import { TransactionDetailPanel } from '../components/TransactionDetailPanel'
import { Card, Badge } from '../components/ui'
import { indiaLedgerDay } from '../lib/date'
import { formatMoney } from '../lib/money'
import type { CaptureCategory, LedgerAccount, Transaction, TransactionDraft } from '../types'

type Filter = 'all' | 'spend' | 'income' | 'transfers' | 'shared'
const noAccounts: LedgerAccount[] = []
const noCategories: CaptureCategory[] = []
const dayHeading = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

export function TransactionsPage({
  transactions,
  demoMode,
  selectedTransactionId,
  accounts = noAccounts,
  categories = noCategories,
  onSearch,
  onFetchById,
  hasMore = false,
  onLoadMore,
  onUpdate,
  onVoid
}: {
  transactions: Transaction[]
  demoMode: boolean
  selectedTransactionId?: string
  accounts?: LedgerAccount[]
  categories?: CaptureCategory[]
  onSearch?: (query: string) => Promise<Transaction[]>
  onFetchById?: (id: string) => Promise<Transaction>
  hasMore?: boolean
  onLoadMore?: () => Promise<void>
  onUpdate?: (id: string, draft: TransactionDraft, reason: string) => Promise<void>
  onVoid?: (id: string, reason: string) => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [account, setAccount] = useState('all')
  const [date, setDate] = useState('')
  const [selectedId, setSelectedId] = useState(selectedTransactionId)
  const [searchResults, setSearchResults] = useState<{ query: string; rows: Transaction[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchIssue, setSearchIssue] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [fetchedTransaction, setFetchedTransaction] = useState<Transaction | null>(null)
  const [loadingSelected, setLoadingSelected] = useState(false)
  const [selectedIssue, setSelectedIssue] = useState('')
  const [selectedAttempt, setSelectedAttempt] = useState(0)
  useEffect(() => {
    const query = search.trim()
    if (!query || !onSearch) {
      setSearchResults(null)
      setSearching(false)
      setSearchIssue('')
      return
    }
    let current = true
    const timeout = window.setTimeout(() => {
      setSearching(true)
      setSearchIssue('')
      void onSearch(query)
        .then((results) => {
          if (current) setSearchResults({ query, rows: results })
        })
        .catch(() => {
          if (current) setSearchIssue('Search is temporarily unavailable. Your ledger was not changed.')
        })
        .finally(() => {
          if (current) setSearching(false)
        })
    }, 250)
    return () => {
      current = false
      window.clearTimeout(timeout)
    }
  }, [onSearch, search])
  const query = search.trim()
  const currentMatches = searchResults?.query === query ? searchResults.rows : null
  const visibleTransactions = currentMatches ?? transactions
  const selectedTransaction = visibleTransactions.find((transaction) => transaction.id === selectedId)
    ?? transactions.find((transaction) => transaction.id === selectedId)
    ?? (fetchedTransaction?.id === selectedId ? fetchedTransaction : undefined)

  useEffect(() => {
    setSelectedId(selectedTransactionId)
    setFetchedTransaction(null)
    setSelectedIssue('')
  }, [selectedTransactionId])

  useEffect(() => {
    if (!selectedId || selectedTransaction || !onFetchById) {
      setLoadingSelected(false)
      return
    }
    let current = true
    setLoadingSelected(true)
    setSelectedIssue('')
    void onFetchById(selectedId)
      .then((transaction) => {
        if (current) setFetchedTransaction(transaction)
      })
      .catch(() => {
        if (current) setSelectedIssue('Could not load this ledger entry. Check the connection and try again.')
      })
      .finally(() => {
        if (current) setLoadingSelected(false)
      })
    return () => { current = false }
  }, [onFetchById, selectedAttempt, selectedId, selectedTransaction])
  const accountOptions = useMemo(() => [...new Set(visibleTransactions.flatMap((transaction) => [transaction.account, transaction.destinationAccount].filter((name): name is string => Boolean(name))))].sort((left, right) => left.localeCompare(right)), [visibleTransactions])
  const filtered = useMemo(() => visibleTransactions.filter((transaction) => {
    const haystack = `${transaction.merchant} ${transaction.category} ${transaction.account} ${transaction.destinationAccount ?? ''} ${transaction.note ?? ''}`.toLowerCase()
    const matchesSearch = haystack.includes(query.toLowerCase())
    const matchesFilter = filter === 'all' || (filter === 'income' && transaction.kind === 'credit') || (filter === 'spend' && transaction.kind === 'debit') || (filter === 'transfers' && transaction.kind === 'transfer') || (filter === 'shared' && (transaction.kind === 'settlement' || transaction.memberSplits.length > 0))
    const matchesAccount = account === 'all' || transaction.account === account || transaction.destinationAccount === account
    return matchesSearch && matchesFilter && matchesAccount && (!date || indiaLedgerDay(transaction.occurredAt) === date)
  }), [account, date, filter, query, visibleTransactions])
  const days = useMemo(() => {
    const groups = new Map<string, Transaction[]>()
    for (const transaction of filtered) {
      const day = indiaLedgerDay(transaction.occurredAt)
      const rows = groups.get(day)
      if (rows) rows.push(transaction)
      else groups.set(day, [transaction])
    }
    // Sort the ISO dates only. Preserve the ledger's stable cursor order within a day.
    return [...groups].sort(([left], [right]) => right.localeCompare(left))
  }, [filtered])
  const netPaise = filtered.reduce((total, transaction) => total + (transaction.kind === 'transfer' || transaction.kind === 'settlement' || transaction.kind === 'adjustment' ? 0 : transaction.kind === 'credit' ? transaction.amountPaise : -transaction.amountPaise), 0)
  // The search endpoint returns at most 200 matches before the local filters.
  const boundedSearch = Boolean(currentMatches && currentMatches.length >= 200)
  const partialActivity = !currentMatches && hasMore

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-end justify-between">
        <div><p className="text-sm font-medium text-[#738078] tone-muted">Activity by date</p><h1 className="font-display mt-1 text-3xl font-bold tracking-[-0.05em]">Transactions</h1></div>
        {demoMode && <Badge tone="green">Demo data</Badge>}
      </div>
      <Card className="mt-6 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a958f] tone-subtle" aria-hidden="true" />
          <label className="sr-only" htmlFor="transaction-search">Search transactions</label>
          <input id="transaction-search" name="transaction-search" type="search" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search merchant, category, account, or note…" className="min-h-12 w-full rounded-2xl border border-line bg-[#fafbf9] pl-11 pr-10 text-sm outline-none focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 dark:bg-night-input" />
          {search && <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-xl text-[#79857f] tone-muted transition hover:bg-moss-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400" aria-label="Clear Search"><X className="h-4 w-4" aria-hidden="true" /></button>}
        </div>
        <p className="text-xs text-[#748079] tone-muted" role="status" aria-live="polite">{searching ? 'Searching your complete ledger…' : searchIssue}</p>
        <div className="mt-3 grid gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-2">
            <SlidersHorizontal className="mr-1 hidden h-4 w-4 shrink-0 text-[#77837d] tone-muted sm:block" aria-hidden="true" />
            {(['all', 'spend', 'income', 'transfers', 'shared'] as Filter[]).map((item) => <button key={item} onClick={() => setFilter(item)} aria-pressed={filter === item} className={`min-h-11 shrink-0 rounded-full px-2.5 py-2 text-xs font-semibold capitalize transition focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 sm:px-3.5 ${filter === item ? 'bg-moss-900 text-white dark:bg-[#27604e]' : 'bg-[#f1f3ef] text-[#68746e] tone-muted hover:bg-moss-100 dark:bg-night-raised'}`}>{item}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid min-w-0 gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#748079] tone-muted">
              Account
              <select name="account-filter" aria-label="Filter by account" autoComplete="off" value={account} onChange={(event) => setAccount(event.target.value)} className="min-h-11 min-w-0 rounded-xl border border-line bg-white px-2 text-sm font-semibold normal-case tracking-normal text-ink outline-none focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 dark:bg-night-input">
                <option value="all">All accounts</option>
                {accountOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#748079] tone-muted">
              Date (India)
              <span className="relative flex">
                <input name="date-filter" aria-label="Filter by transaction date in India" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="peer min-h-11 w-full min-w-0 rounded-xl border border-line bg-white px-2 text-sm font-semibold normal-case tracking-normal text-ink outline-none focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 dark:bg-night-input" />
                {!date && <span aria-hidden="true" className="pointer-events-none absolute inset-px flex items-center justify-between rounded-[11px] bg-white px-2 text-sm normal-case tracking-normal text-ink peer-focus:hidden dark:bg-night-input">All dates <CalendarDays className="h-4 w-4 shrink-0 tone-muted" /></span>}
              </span>
            </label>
          </div>
          {date && <button type="button" onClick={() => setDate('')} className="min-h-11 justify-self-end rounded-xl px-2 text-xs font-semibold text-moss-700 hover:underline focus-visible:ring-2 focus-visible:ring-moss-400">Clear date filter</button>}
        </div>
      </Card>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#748079] tone-muted"><span>{filtered.length} {filtered.length === 1 ? 'transaction' : 'transactions'}</span><span className="tabular-nums">Net of shown entries: <strong className={netPaise >= 0 ? 'text-moss-700' : 'text-ink'}>{formatMoney(netPaise, { sign: true })}</strong></span></div>
      {boundedSearch ? <p className="mt-2 px-1 text-sm tone-muted">Showing matches from the first 200 search results. Use a more specific search to find older entries.</p> : partialActivity && <p className="mt-2 px-1 text-sm tone-muted">{query && onSearch ? 'Showing matches in loaded activity only.' : 'Older activity is available. Load more to include it in this list and subtotal.'}</p>}
      {loadingSelected && <p role="status" className="mt-3 rounded-2xl border border-line bg-white px-4 py-3 text-sm text-[#66746d] tone-muted dark:bg-night-surface">Loading the supporting ledger entry…</p>}
      {selectedIssue && <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><span>{selectedIssue}</span><button type="button" onClick={() => setSelectedAttempt((current) => current + 1)} className="min-h-11 rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-amber-800 dark:bg-night-raised dark:text-amber-200">Try loading entry again</button></div>}
      <Card className="mt-3 px-3 sm:px-5">
        {days.length ? days.map(([day, rows]) => (
          <section key={day} className="pb-1 pt-3">
            <div className="flex items-baseline justify-between gap-2 rounded-lg bg-[#f1f3ef] px-3 py-2 dark:bg-night-raised">
              <h2 id={`activity-day-${day}`} className="text-sm font-semibold text-ink">{day ? <time dateTime={day}>{dayHeading.format(new Date(day))}</time> : 'Date unavailable'}</h2>
              <span className="shrink-0 text-xs tabular-nums tone-muted">{rows.length} shown</span>
            </div>
            <ul aria-labelledby={`activity-day-${day}`} className="divide-y divide-line px-1">
              {rows.map((transaction) => <li key={transaction.id}><TransactionRow transaction={transaction} compact showDate={false} onSelect={() => setSelectedId(transaction.id)} /></li>)}
            </ul>
          </section>
        )) : <div className="py-16 text-center"><Search className="mx-auto h-7 w-7 text-[#9aa49f] tone-subtle" aria-hidden="true" /><p className="mt-3 font-semibold">{boundedSearch ? 'No matches within these 200 results' : partialActivity ? 'No matches in the activity shown' : 'No matching transactions'}</p><p className="mt-1 text-sm text-[#7b8781] tone-muted">{partialActivity && (!query || !onSearch) ? 'Load older activity or try a different filter.' : 'Try another search or filter.'}</p></div>}
      </Card>
      {(!query || !onSearch) && hasMore && onLoadMore && <div className="mt-4 flex justify-center"><button type="button" disabled={loadingMore} onClick={() => { setLoadingMore(true); void onLoadMore().finally(() => setLoadingMore(false)) }} className="min-h-11 rounded-xl border border-line bg-white px-5 text-sm font-semibold transition hover:border-moss-300 hover:bg-moss-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 disabled:cursor-wait disabled:opacity-60 dark:bg-night-surface dark:hover:bg-night-raised">{loadingMore ? 'Loading older activity…' : 'Load older activity'}</button></div>}
      {selectedTransaction && (
        <TransactionDetailPanel
          transaction={selectedTransaction}
          accounts={accounts}
          categories={categories}
          onClose={() => { setSelectedId(undefined); setFetchedTransaction(null); setSelectedIssue('') }}
          onUpdate={onUpdate}
          onVoid={onVoid}
        />
      )}
    </div>
  )
}
