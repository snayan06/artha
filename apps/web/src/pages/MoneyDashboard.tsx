import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { getManagedAccounts } from '../lib/api'
import { getMoneyOverview, indiaDate, type Overview, type Scope } from '../lib/moneyChat'
import { formatMoney } from '../lib/money'
import { AppLink } from '../lib/router'
import type { CaptureContext, ManagedAccount } from '../types'

export function MoneyDashboard({ scope, setScope, ctx, refresh, onOpen, children }: {
  scope: Scope; setScope: (s: Scope) => void; ctx: CaptureContext; refresh: number; onOpen: (id: string) => void; children: ReactNode
}) {
  const [filters, setFilters] = useState(false), [search, setSearch] = useState(scope.search || '')
  const [data, setData] = useState<Overview | null>(null), [offset, setOffset] = useState(0), [epoch, setEpoch] = useState(0)
  const [busy,setBusy] = useState(false), [error,setError] = useState(false)
  const [balancesOpen, setBalancesOpen] = useState(false), [balances, setBalances] = useState<ManagedAccount[] | null>(null), [balanceError, setBalanceError] = useState(false)
  const [drill,setDrill] = useState<{ kind?: 'income'|'expense'; merchant?:string }>({})
  const evidence = useRef<HTMLElement>(null)
  const filtered = Boolean(scope.category || scope.account_id || scope.search)
  useEffect(() => {
    let current = true
    setBusy(true); setError(false); setData(null)
    void getMoneyOverview({ ...scope, ...drill }, offset).then(r => { if(current) setData(r) })
      .catch(() => { if(current) setError(true) }).finally(() => { if(current) setBusy(false) })
    return () => { current = false }
  }, [scope, offset, refresh, epoch, drill])
  useEffect(() => {
    if (!balancesOpen) return
    let current = true; setBalanceError(false); setBalances(null)
    void getManagedAccounts().then(a => { if(current) setBalances(a.filter(a => !a.isArchived)) }).catch(() => { if(current) setBalanceError(true) })
    return () => { current = false }
  }, [balancesOpen, refresh, epoch])
  function change(s: Scope) { setOffset(0); setDrill({}); setScope(s) }
  function showEvidence(d: typeof drill) { setOffset(0); setDrill(d); evidence.current?.focus(); }
  const max = Math.max(data?.income_paise ?? 0, data?.spend_paise ?? 0, 1)
  return <>
    <div className="money-toolbar money-controls"><label>Month<input aria-label="Period" type="month" min="1900-01" max="2099-12" value={scope.month}
      onChange={e => { if (/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(e.target.value)) change({ ...scope, month: e.target.value }) }} /></label>
      <button aria-expanded={filters} onClick={()=>setFilters(v=>!v)}><SlidersHorizontal size={16}/>Filters{filtered ? ' · on' : ''}</button></div>
    {filters && <div className="money-filters">
      <label>Category<select aria-label="Category" value={scope.category || ''} onChange={e=>change({...scope,category:e.target.value || undefined})}><option value="">All categories</option>{ctx.categories.map(c=><option key={c.id} value={c.name}>{c.name}</option>)}</select></label>
      <label>Account<select aria-label="Account" value={scope.account_id || ''} onChange={e=>change({...scope,account_id:e.target.value || undefined})}><option value="">All accounts</option>{ctx.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <form onSubmit={e=>{e.preventDefault();change({...scope,search:search.trim() || undefined})}}><label>Search<input maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/></label><button>Apply</button></form>
      <button onClick={()=>{setSearch('');change({month:scope.month || indiaDate().slice(0,7)})}}>Clear filters</button></div>}
    {filtered && <p className="money-muted">Showing: {[scope.category, ctx.accounts.find(a=>a.id===scope.account_id)?.name, scope.search].filter(Boolean).join(' · ')}</p>}
    {(drill.kind || drill.merchant) && <div className="money-crumb">Viewing {drill.merchant || (drill.kind === 'income' ? 'income' : 'spending')} <button onClick={()=>showEvidence({})}>Show full view</button></div>}
    {busy && <p role="status">Checking the ledger…</p>}{error && <p role="alert" className="money-warning">The full ledger could not be checked. No estimated totals are shown. <button onClick={()=>setEpoch(n=>n+1)}>Retry report</button></p>}
    {data && <section className="money-report"><h2>{scope.category && data.expense_count && !drill.kind && !drill.merchant ? 'Spending by merchant' : 'Money in and out'}</h2>
      {scope.category && data.expense_count > 0 && !drill.kind && !drill.merchant ? <>
        {data.merchants.slice(0,3).map(m=><button className="money-metric" key={m.label} onClick={()=>showEvidence({merchant:m.label,kind:'expense'})}><span>{m.label}<strong>{formatMoney(m.amount_paise)}</strong></span><progress max={Math.max(data.merchants[0]?.amount_paise || 1,1)} value={m.amount_paise}/></button>)}
        <p>Category total: {formatMoney(data.spend_paise)}</p></> :
        ([['Recorded income',data.income_paise,data.income_count,'income'],['Recorded spending',data.spend_paise,data.expense_count,'expense']] as const)
          .filter(([, , , kind])=> !drill.kind || drill.kind === kind)
          .map(([label,amount,count,kind])=><button className={'money-metric '+kind} key={kind} onClick={()=>showEvidence({kind})}>
            <span>{label}<strong>{count ? formatMoney(amount) : 'Not recorded'}</strong></span><progress max={max} value={amount}/></button>)}
      <small>Spending counts your share of confirmed purchases. Transfers and card repayments are not spending.</small></section>}
    {!drill.kind && !drill.merchant && <details className="money-companion"><summary>Reports for this view</summary>
      {children}</details>}
    <section ref={evidence} tabIndex={-1} className="money-entries"><div><h2>Income &amp; expense entries</h2><AppLink to="/transactions">All activity →</AppLink></div>
      {data && !data.entries.length && <p>No matching entries in this view.</p>}
      {data?.entries.map(e=><button key={e.id} className="money-source" onClick={()=>onOpen(e.id)}><span>{e.label}<small>{e.occurred_on} · {e.category}</small></span><strong>{e.kind==='income' ? '+' : ''}{formatMoney(e.amount_paise)}</strong></button>)}
      {(offset > 0 || data?.has_more) && <div className="money-actions"><button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-100))}>Previous entries</button>
        <button disabled={!data?.has_more} onClick={()=>setOffset(n=>n+100)}>Next entries</button></div>}
    </section>
    <details className="money-companion" onToggle={e=>setBalancesOpen(e.currentTarget.open)}><summary>Current balances</summary><p>Across all dates, independent of the selected month.</p>
      {balanceError ? <p role="alert">Could not load balances. <button onClick={()=>setEpoch(n=>n+1)}>Retry</button></p> : balances ? balances.map(a=><div key={a.id} className="money-source"><span>{a.name}{a.kind==='credit_card' ? a.currentBalancePaise > 0 ? ' · credit balance' : ' · outstanding' : ''}</span><strong>{formatMoney(a.kind==='credit_card' ? Math.abs(a.currentBalancePaise) : a.currentBalancePaise)}</strong></div>) : <p>Loading balances…</p>}
      <AppLink to="/settings" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Manage accounts &amp; cards</AppLink>
    </details>
  </>
}
