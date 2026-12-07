import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { accountGroups, cardCycle } from '../lib/accountGroups'
import type { AccountPosition } from '../lib/api'
import { formatMoney } from '../lib/money'
import { AppLink } from '../lib/router'
import type { ManagedAccount } from '../types'

function BalanceLine({account:a}:{account:ManagedAccount}) {
  const card=a.kind==='credit_card'
  const detail=card ? a.currentBalancePaise>0 ? 'In credit' : a.currentBalancePaise===0 ? 'Nothing owed' : 'Currently owed'
    : a.kind==='bank' ? 'Bank balance' : a.kind==='wallet' ? 'Wallet balance' : a.kind==='cash' ? 'Cash on hand' : 'Tracked balance'
  return <li className="money-source"><span>{a.name}<small>{detail}</small>
    {card && cardCycle(a) && <small>{cardCycle(a)}</small>}</span><strong>{formatMoney(card ? Math.abs(a.currentBalancePaise) : a.currentBalancePaise)}</strong></li>
}

function BalanceGroup({title,rows,amount,caption,note}:{title:string;rows:ManagedAccount[];amount:number|null;caption:string;note?:string}) {
  const [open,setOpen]=useState(()=>window.matchMedia?.('(min-width: 768px)').matches === true)
  const listId='balance-group-'+rows[0].kind
  return <div className="money-balance-group">
    <h3><button className="money-balance-toggle" type="button" aria-expanded={open} aria-controls={listId} onClick={()=>setOpen(!open)}>
      <span>{title}<small>{caption}</small></span>{amount!==null && <strong>{formatMoney(amount)}</strong>}<ChevronDown size={18} aria-hidden="true"/>
    </button></h3>
    {note && <p className="money-balance-note">{note}</p>}
    <ul id={listId} hidden={!open}>{rows.map(a=><BalanceLine key={a.id} account={a}/>)}</ul>
  </div>
}

export function MoneyAccountPosition({position,error,retry}:{position:AccountPosition|null;error:boolean;retry:()=>void}) {
  return <section className="money-report money-balance-card" aria-label="Tracked account balances">
    <h2>Current balances</h2><small>All dates · from your ledger, not a live bank feed</small>
    {error ? <p role="alert">Could not load balances. <button className="money-account-link" onClick={retry}>Retry balances</button></p> :
      !position ? <p role="status">Loading balances…</p> : !position.accounts.length ? <p>No active accounts yet.</p> :
      <div className="money-balance-groups">{accountGroups(position.accounts).filter(g=>g.rows.length>0).map(g=><BalanceGroup key={g.id} title={g.title} rows={g.rows}
        amount={g.id==='money' ? position.available : g.id==='cards' ? position.owed : null}
        caption={g.id==='money' ? 'Available in your accounts' : g.id==='cards' ? 'Currently owed · not a statement bill' : 'Not included in available money'}
        note={g.id==='cards' && position.cardCredit ? `Also ${formatMoney(position.cardCredit)} in card credit, separate from money owed.` : undefined}/>)}</div>}
    <AppLink to="/settings" className="money-account-link">Manage accounts &amp; cards</AppLink>
  </section>
}
