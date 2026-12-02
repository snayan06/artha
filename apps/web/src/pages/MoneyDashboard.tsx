import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { getManagedAccounts } from '../lib/api'
import { getMoneyOverview, indiaDate, type Overview, type Scope } from '../lib/moneyChat'
import { formatMoney } from '../lib/money'
import { AppLink, useRouter } from '../lib/router'
import type { CaptureContext, ManagedAccount } from '../types'

const dayLabel = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'})
const monthLabel = new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'})
function BalanceLine({account:a}:{account:ManagedAccount}){
  const card=a.kind==='credit_card'
  return <li className="money-source"><span>{a.name}<small>{card ? a.currentBalancePaise>0?'Card credit in your favour':'Card amount owed' : 'Tracked balance'}</small></span><strong>{formatMoney(card?Math.abs(a.currentBalancePaise):a.currentBalancePaise)}</strong></li>
}

export function MoneyDashboard({ scope, setScope, ctx, refresh, onOpen, children }: {
  scope: Scope; setScope: (s: Scope) => void; ctx: CaptureContext; refresh: number; onOpen: (id: string) => void; children: ReactNode
}) {
  const [filters, setFilters] = useState(false), [search, setSearch] = useState(scope.search || '')
  const [data, setData] = useState<Overview | null>(null), [offset, setOffset] = useState(0), [epoch, setEpoch] = useState(0)
  const [busy,setBusy] = useState(false), [error,setError] = useState(false)
  const [balances, setBalances] = useState<ManagedAccount[] | null>(null), [balanceError, setBalanceError] = useState(false)
  const [drill,setDrill] = useState<{ kind?: 'income'|'expense'; merchant?:string }>({})
  const evidence = useRef<HTMLElement>(null)
  const {navigate} = useRouter()
  const filtered = Boolean(scope.category || scope.account_id || scope.search)
  useEffect(() => {
    let current = true
    setBusy(true); setError(false); setData(null)
    void getMoneyOverview({ ...scope, ...drill }, offset).then(r => { if(current) setData(r) })
      .catch(() => { if(current) setError(true) }).finally(() => { if(current) setBusy(false) })
    return () => { current = false }
  }, [scope, offset, refresh, epoch, drill])
  useEffect(() => {
    let current = true; setBalanceError(false); setBalances(null)
    void getManagedAccounts().then(a => { if(current) setBalances(a.filter(a => !a.isArchived)) }).catch(() => { if(current) setBalanceError(true) })
    return () => { current = false }
  }, [refresh, epoch])
  function change(s: Scope) { setOffset(0); setDrill({}); setScope(s) }
  function showEvidence(d: typeof drill) { setOffset(0); setDrill(d); evidence.current?.focus(); }
  const categories = [...(data?.categories ?? [])].sort((a,b)=>b.amount_paise-a.amount_paise || a.label.localeCompare(b.label))
  const period = monthLabel.format(new Date(scope.month+'-01T12:00:00+05:30'))
  const addEntry = () => navigate('/add',{manual:true})
  function categoryRow(group:NonNullable<Overview['categories']>[number]){
    return <li key={group.label}><button className="money-metric" onClick={()=>change({...scope,category:group.label})}>
      <span>{group.label}<strong>{formatMoney(group.amount_paise)}</strong></span>
      <span className="money-category-track" aria-hidden="true"><i style={{width:`${Math.min(100,100*group.amount_paise/(data?.spend_paise || 1))}%`}}/></span>
    </button></li>
  }
  return <>
    <div className="money-toolbar money-controls"><label>Month<input aria-label="Period" type="month" min="1900-01" max="2099-12" value={scope.month}
      onChange={e => { if (/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(e.target.value)) change({ ...scope, month: e.target.value }) }} /></label>
      <div className="money-dashboard-actions"><button className="money-filter-button" aria-label={filtered?'Filters · on':'Filters'} aria-expanded={filters} onClick={()=>setFilters(v=>!v)}><SlidersHorizontal size={16} aria-hidden="true"/><span>Filters{filtered ? ' · on' : ''}</span></button>
        <button type="button" className="money-dashboard-add" aria-label="Add entry" onClick={addEntry}><Plus size={16} aria-hidden="true"/>Add<span> entry</span></button></div></div>
    {filters && <div className="money-filters">
      <label>Category<select aria-label="Category" value={scope.category || ''} onChange={e=>change({...scope,category:e.target.value || undefined})}><option value="">All categories</option>{ctx.categories.map(c=><option key={c.id} value={c.name}>{c.name}</option>)}</select></label>
      <label>Account<select aria-label="Account" value={scope.account_id || ''} onChange={e=>change({...scope,account_id:e.target.value || undefined})}><option value="">All accounts</option>{ctx.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <form onSubmit={e=>{e.preventDefault();change({...scope,search:search.trim() || undefined})}}><label>Search<input maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/></label><button>Apply</button></form>
      <button onClick={()=>{setSearch('');change({month:scope.month || indiaDate().slice(0,7)})}}>Clear filters</button></div>}
    {filtered && <p className="money-muted">Showing: {[scope.category, ctx.accounts.find(a=>a.id===scope.account_id)?.name, scope.search].filter(Boolean).join(' · ')}</p>}
    {(drill.kind || drill.merchant) && <div className="money-crumb">Viewing {drill.merchant || (drill.kind === 'income' ? 'income' : 'spending')} <button onClick={()=>showEvidence({})}>Show full view</button></div>}
    {busy && <p role="status">Checking the ledger…</p>}{error && <p role="alert" className="money-warning">The full ledger could not be checked. No estimated totals are shown. <button onClick={()=>setEpoch(n=>n+1)}>Retry report</button></p>}
    {data && <section className="money-report" aria-label={`Income and spending for ${period}`}><h2>{scope.category && data.expense_count && !drill.kind && !drill.merchant ? 'Spending by description' : 'Money in and out'}</h2>
      <p className="money-muted">{period}</p>
      {scope.category && data.expense_count > 0 && !drill.kind && !drill.merchant ? <>
        {data.merchants.slice(0,3).map(m=><button className="money-metric" key={m.label} onClick={()=>showEvidence({merchant:m.label,kind:'expense'})}><span>{m.label}<strong>{formatMoney(m.amount_paise)}</strong></span></button>)}
        <p>Category total: {formatMoney(data.spend_paise)}</p></> :
        <div className="money-summary-pair">{([['Recorded spending',data.spend_paise,data.expense_count,'expense'],['Recorded income',data.income_paise,data.income_count,'income']] as const)
          .filter(([, , , kind])=> !drill.kind || drill.kind === kind)
          .map(([label,amount,count,kind])=><button className={'money-metric '+kind} key={kind} onClick={()=>showEvidence({kind})}>
            <span>{label}<strong className={count?'':'money-absent'}>{count ? formatMoney(amount) : 'Not recorded'}</strong></span></button>)}</div>}
      <small>Spending counts your share of confirmed purchases. Transfers and card repayments are not spending.</small></section>}
    <section className="money-report" aria-label="Tracked account balances"><h2>Current balances</h2><p className="money-muted">All dates · From your ledger, not a live bank feed.</p>
      {balanceError ? <p role="alert">Could not load balances. <button onClick={()=>setEpoch(n=>n+1)}>Retry balances</button></p> : !balances ? <p role="status">Loading balances…</p> :
        !balances.length ? <p>No active accounts yet.</p> : <>
          <ul>{balances.slice(0,2).map(a=><BalanceLine key={a.id} account={a}/>)}</ul>
          {balances.length>2 && <details><summary>More accounts ({balances.length-2})</summary><ul>{balances.slice(2).map(a=><BalanceLine key={a.id} account={a}/>)}</ul></details>}
        </>}
      <AppLink to="/settings" className="money-account-link">Manage accounts &amp; cards</AppLink>
    </section>
    {!scope.category && !drill.kind && categories.length>0 && <section className="money-report" aria-label="Spending by category"><h2>Spending by category</h2><p className="money-muted">Each bar shows its share of recorded spending in this view. Select a category to see its entries.</p>
      <ul>{categories.slice(0,3).map(categoryRow)}</ul>
      {categories.length>3 && <details><summary>More categories ({categories.length-3})</summary><ul>{categories.slice(3).map(categoryRow)}</ul></details>}
    </section>}
    <button type="button" className="money-account-link" onClick={()=>navigate('/money',{pendingOnly:true})}>Review unsaved drafts →</button>
    {!drill.kind && !drill.merchant && <details className="money-companion"><summary>Reports for this view</summary>
      {children}</details>}
    <section ref={evidence} tabIndex={-1} className="money-entries"><div><h2>Income &amp; expense entries</h2><AppLink to="/transactions">All activity →</AppLink></div>
      {data && !data.entries.length && <p>No matching entries for {period}. {filtered ? 'Try changing your filters.' : 'Add an entry to start tracking this month.'}</p>}
      {data?.entries.map(e=><button key={e.id} className="money-source" onClick={()=>onOpen(e.id)}><span>{e.label}<small>{dayLabel.format(new Date(e.occurred_on+'T12:00:00+05:30'))} · {e.category}</small></span><strong>{e.kind==='income' ? '+' : ''}{formatMoney(e.amount_paise)}</strong></button>)}
      {(offset > 0 || data?.has_more) && <div className="money-actions"><button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-100))}>Previous entries</button>
        <button disabled={!data?.has_more} onClick={()=>setOffset(n=>n+100)}>Next entries</button></div>}
    </section>
  </>
}
