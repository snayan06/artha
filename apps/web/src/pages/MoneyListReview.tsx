import { useEffect, useRef, useState } from 'react'
import type { CaptureContext, ManagedAccount, TransactionDraft } from '../types'
import { getManagedAccounts } from '../lib/api'
import { isCardPurchase } from '../lib/cardPurchase'
import { isLedgerClock, isValidTransactionDate } from '../lib/date'
import { formatMoney } from '../lib/money'
import { batchChildId, confirmDiary, getDiary, indiaDate, isAgentBatch, isMatchContext, patchDiary, PossibleDuplicate, type AgentBatch, type DiaryRow } from '../lib/moneyChat'
import { trackUsage } from '../lib/productUsage'
import './moneyListReview.css'

const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
type Load = { plan:AgentBatch; rows:DiaryRow[]; accounts:ManagedAccount[] }
type Props = { parentId:string; cached:DiaryRow[]; ctx:CaptureContext; connected:boolean; restore:(row:DiaryRow)=>TransactionDraft
  onRow:(row:DiaryRow)=>void; onLedger:()=>void; onBack:(row?:DiaryRow)=>void; onReceipt:(id:string)=>void }

function purchase(row:DiaryRow, item:AgentBatch['items'][number], parentId:string, report:boolean, draft:TransactionDraft,
    ctx:CaptureContext, accounts:ManagedAccount[], now:number):{label:string; ready?:TransactionDraft} {
  if (row.status==='confirmed') return {label:row.receipt_id?'Already saved':'Check the receipt in chat'}
  if (row.status==='cancelled') return {label:'Skipped'}
  const stored=row.draft
  if (item.needs_review || row.status!=='pending' || !record(stored) || stored.batchParent!==parentId ||
      stored.format!=='review-v1' || !record(stored.value) || row.text!==item.text) return {label:'Review this line in chat'}
  if (stored.comparison==='possible' || item.comparison==='possible') return {label:isMatchContext(stored.match_context)
    ? 'Possible match: '+stored.match_context : 'Possible match — review separately'}
  if (item.comparison==='account' || !item.draft.account_id) return {label:'Review the payment account'}
  if (draft.kind!=='debit' || item.draft.kind!=='expense') return {label:'Review separately in chat'}
  // A group can use only unchanged, verified purchase facts. Any edited entry
  // or extra accounting field belongs in its individual review.
  if (row.version!==2 || (report ? item.comparison!=='missing' || stored.comparison!=='missing' : stored.comparison!=null) ||
      draft.amountPaise!==item.draft.amount_paise || !Number.isSafeInteger(draft.amountPaise) || draft.amountPaise<=0 ||
      draft.merchant!==item.draft.description || draft.occurredAt!==item.draft.occurred_on ||
      stored.value.occurredTimeIST!==item.draft.occurred_time || (draft.occurredTimeIST!=null && !isLedgerClock(draft.occurredTimeIST)) ||
      !isValidTransactionDate(draft.occurredAt) || draft.occurredAt>indiaDate(new Date(now)) ||
      (draft.occurredTimeIST && Date.parse(draft.occurredAt+'T'+draft.occurredTimeIST+':00+05:30')>now) ||
      !Array.isArray(stored.value.memberSplits) || stored.value.memberSplits.length || draft.note || draft.warnings?.length ||
      draft.metadata || draft.categorySuggestion || draft.platform || draft.subcategory || draft.destinationAccount || draft.destinationAccountId!=null)
    return {label:'Check the details in chat'}
  const account=accounts.find(a=>a.id===draft.sourceAccountId && a.id===item.draft.account_id)
  if (!account || account.isArchived || account.currency!=='INR' || !ctx.accounts.some(a=>a.id===account.id) ||
      (isCardPurchase(draft) && account.kind!=='credit_card')) return {label:'Check the payment account in chat'}
  const category=ctx.categories.find(c=>(c.kind==='expense' || c.kind==='both') && c.name===draft.category &&
    c.name.toLowerCase()===item.draft.category?.toLowerCase())
  if (!category) return {label:'Choose a category in chat'}
  return {label:'Ready',ready:{...draft,account:account.name}}
}

export function MoneyListReview({parentId,cached,ctx,connected,restore,onRow,onLedger,onBack,onReceipt}:Props) {
  const [load,setLoad]=useState<Load|null>(null), [attempt,setAttempt]=useState(0), [loadError,setLoadError]=useState(false)
  const [selected,setSelected]=useState<Record<string,number>>({}), [message,setMessage]=useState(''), [busy,setBusy]=useState(false)
  const [unknown,setUnknown]=useState(false)
  const active=useRef(true), lock=useRef(false), online=useRef(connected)
  useEffect(()=>{online.current=connected},[connected])
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    let current=true
    const known=new Map((attempt?[]:cached).map(r=>[r.id,r]))
    async function read(){
      const parent=known.get(parentId) ?? await getDiary(parentId)
      if (parent.id!==parentId || parent.status!=='answered' || !isAgentBatch(parent.draft)) throw new Error('List not ready')
      const plan=parent.draft
      const ids=await Promise.all(plan.items.map((_,i)=>batchChildId(parentId,i)))
      const rows:DiaryRow[]=[]
      // Keep long lists usable across history pages. Bound concurrent reads.
      for(let i=0;i<ids.length;i+=5){
        if(!current) return
        rows.push(...await Promise.all(ids.slice(i,i+5).map(id=>known.get(id) ?? getDiary(id))))
      }
      if (!rows.every((r,i)=>r.id===ids[i])) throw new Error('Unverified list')
      const accounts=await getManagedAccounts({requirePaymentDetails:true})
      if(current){setLoad({plan,rows,accounts});setUnknown(false)}
    }
    void read().catch(()=>{if(current)setLoadError(true)})
    return ()=>{current=false}
  },[parentId,cached,attempt])
  const now=Date.now()
  const entries=load?.rows.map((row,i)=>({row,...purchase(row,load.plan.items[i],parentId,!!load.plan.reconciliation,restore(row),ctx,load.accounts,now)})) ?? []
  const picked=entries.filter(entry=>entry.ready && selected[entry.row.id]===entry.row.version)
  const total=picked.reduce((n,e)=>n+e.ready!.amountPaise,0)
  const readyCount=entries.filter(e=>e.ready).length
  const savedCount=entries.filter(e=>e.row.status==='confirmed' && e.row.receipt_id).length
  const skippedCount=entries.filter(e=>e.row.status==='cancelled').length
  const heldCount=entries.length-readyCount-savedCount-skippedCount
  function changed(row:DiaryRow){
    if(!active.current)return
    onRow(row)
    setLoad(v=>v && ({...v,rows:v.rows.map(r=>r.id===row.id && r.version<=row.version ? row : r)}))
  }
  async function save(){
    if(!load || !picked.length || lock.current || !connected || unknown)return
    lock.current=true;setBusy(true)
    let saved=0, held=0, stopped=false
    try {
      const accounts=await getManagedAccounts({requirePaymentDetails:true})
      if(active.current)setLoad(v=>v && ({...v,accounts}))
      for(const {row,ready} of picked){
        if(!active.current || !online.current){stopped=true;break}
        setMessage('Checking '+ready!.merchant+'…')
        const latest=await getDiary(row.id)
        if(latest.id!==row.id)throw new Error('Unverified row')
        changed(latest)
        if(latest.status==='confirmed' && latest.receipt_id){saved++;continue}
        const index=load.rows.findIndex(r=>r.id===row.id)
        const current=purchase(latest,load.plan.items[index],parentId,!!load.plan.reconciliation,restore(latest),ctx,accounts,Date.now()).ready
        if(latest.version!==row.version || !current || JSON.stringify(current)!==JSON.stringify(ready)){
          if(active.current)setSelected(v=>({...v,[row.id]:0}))
          held++;continue
        }
        if(!active.current || !online.current){stopped=true;break}
        try {
          // Never pass the override for a separate payment. Only the individual
          // duplicate dialogue can authorise an intentional second purchase.
          const result=await confirmDiary(latest,current)
          if(result.id!==row.id || result.status!=='confirmed' || !result.receipt_id) throw new Error('Receipt missing')
          changed(result);saved++;trackUsage('entry_saved')
        } catch(err){
          if(!active.current)return
          if(err instanceof PossibleDuplicate){
            try {
              const label=err.existing.label.replace(/\s+/gu,' ').trim().slice(0,120)
              const detail=label ? 'Similar entry already in ledger: '+label+' · same amount, account and date' : undefined
              const result=await patchDiary(row,'pending',{...row.draft as object,comparison:'possible',...(isMatchContext(detail)?{match_context:detail}:{})},null)
              changed(result);held++;continue
            } catch { /* A competing reviewer or a lost acknowledgement needs a fresh read. */ }
          }
          const latest=await getDiary(row.id).catch(()=>null)
          if(latest?.id===row.id){
            changed(latest)
            if(latest.status==='confirmed' && latest.receipt_id){saved++;continue}
            if(latest.status==='cancelled' || latest.version>row.version){held++;continue}
          } else if(active.current)setUnknown(true)
          stopped=true;break
        }
      }
    } catch {stopped=true;if(active.current)setUnknown(true)}
    finally {
      lock.current=false
      if(active.current){
        setBusy(false)
        setMessage(`${saved} of ${picked.length} selected purchases confirmed.`+
          (held ? ` ${held} left out after a further check.` : '')+
          (stopped?' Saving stopped. Check the remaining purchases before continuing.':' No other entries were saved by this action.'))
        if(saved)onLedger()
      }
    }
  }
  function refresh(){setLoad(null);setLoadError(false);setSelected({});setAttempt(n=>n+1)}
  return <section className="money-workspace money-list-review">
    <header className="money-heading"><h1>Review purchase list</h1><p>Select the purchases to save. Possible matches and incomplete entries stay in chat for individual review.</p></header>
    <div className="money-actions"><button type="button" disabled={busy} onClick={()=>onBack()}>Back to chat</button></div>
    {loadError ? <p role="alert" className="money-warning">Couldn’t load the complete purchase list. <button disabled={!connected} onClick={refresh}>Retry list</button></p>
      : !load ? <p role="status">Loading the purchase list…</p> : <>
        {load.plan.reconciliation && <details className="money-comparison-details"><summary>Original ledger check</summary><p className="money-muted">{load.plan.reconciliation}</p></details>}
        <p aria-label="Current draft counts"><strong>{readyCount} ready</strong> · {savedCount} saved from this list · {heldCount} to review{skippedCount>0?' · '+skippedCount+' skipped':''}</p>
        <div className="money-actions"><button disabled={busy || unknown || !entries.some(e=>e.ready)} onClick={()=>setSelected(Object.fromEntries(entries.filter(e=>e.ready).map(e=>[e.row.id,e.row.version])))}>Select all ready purchases</button></div>
        <ul className="money-list-items">{entries.map(({row,ready,label})=><li key={row.id}>
          {ready ? <label><input type="checkbox" checked={selected[row.id]===row.version} disabled={busy || unknown}
            onChange={e=>{const version=e.target.checked?row.version:0;setSelected(v=>({...v,[row.id]:version}))}}/>
            <span><strong>{ready.merchant} · {formatMoney(ready.amountPaise)}</strong>
              <small>{ready.account} · {ready.category} · {ready.occurredAt}{ready.occurredTimeIST && ' · '+ready.occurredTimeIST+' IST'}</small>
              {!!ready.tags?.some(t=>t.selected) && <small>Tags: {ready.tags.filter(t=>t.selected).map(t=>t.name).join(', ')}</small>}</span></label>
            : <div><strong>{row.text}</strong><small>{label}</small>{row.status==='pending' && <button type="button" className="money-tools-link" disabled={busy} onClick={()=>onBack(row)}>Review in chat</button>}
              {row.status==='confirmed' && row.receipt_id && <button type="button" className="money-tools-link" disabled={busy} onClick={()=>onReceipt(row.receipt_id!)}>View in Activity</button>}</div>}
        </li>)}</ul>
        <div className="money-actions"><button type="button" className="money-entry-primary" disabled={!connected || busy || unknown || !picked.length}
          onClick={()=>void save()}>{busy?'Saving selected purchases…':`Confirm ${picked.length} selected · ${formatMoney(total)}`}</button></div>
        {!connected && <p className="money-muted">Reconnect before saving.</p>}
        {unknown && <p role="alert" className="money-warning">Couldn’t verify the latest purchase details or receipt. Refresh this list before saving again. <button disabled={!connected || busy} onClick={refresh}>Refresh list</button></p>}
      </>}
    <p role="status" aria-live="polite">{message}</p>
  </section>
}
