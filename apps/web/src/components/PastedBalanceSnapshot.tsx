import {useRef,useState} from 'react'
import {createManagedAccount,getManagedAccounts,reconcileAccountBalance} from '../lib/api'
import {formatMoney} from '../lib/money'
import {snapshotInstant} from '../lib/balanceSnapshotTime'
import {balanceNameKey,parsePastedBalances,type BalancePlanRow} from '../lib/pastedBalances'
import type {ManagedAccount} from '../types'

type Row=BalancePlanRow & {key:string; state:'ready'|'done'|'failed'|'unchanged'; attempted?:boolean; message?:string}
const btn='min-h-11 rounded-xl border border-line px-4 text-sm font-semibold disabled:opacity-50'
const primary='min-h-11 rounded-xl bg-moss-900 px-4 text-sm font-semibold text-white disabled:opacity-50'
const describe=(r:BalancePlanRow,v:number)=>r.account?.kind==='credit_card'
  ? formatMoney(Math.abs(v))+(v>0?' credit in your favor':' owed') : formatMoney(v)

export function PastedBalanceSnapshot({accounts,today,onChanged,onBusy,onClose}:{
  accounts:ManagedAccount[];today:()=>string;onChanged:(a:ManagedAccount)=>void;onBusy:(value:boolean)=>void;onClose:()=>void
}){
  const [text,setText]=useState(''),[date,setDate]=useState(''),[when,setWhen]=useState(''),[plan,setPlan]=useState<Row[]|null>(null)
  const [error,setError]=useState(''),[saving,setSaving]=useState(false)
  const lock=useRef(false)
  function review(){
    try {
      const rows=parsePastedBalances(text,accounts)
      const day=today()
      setWhen(snapshotInstant(day));setDate(day)
      setPlan(rows.map(row=>({...row,key:crypto.randomUUID(),state:row.account?.currentBalancePaise===row.target?'unchanged':'ready'})))
      setError('')
    }catch(err){setError(err instanceof Error?err.message:'Check the pasted amounts.')}
  }
  async function confirm(){
    if(!plan || lock.current)return
    lock.current=true;setSaving(true);onBusy(true);setError('')
    try{
      if(date!==today()){setError('The date in India has changed. Go back and review today’s snapshot.');return}
      const fresh=await getManagedAccounts()
      const next=[...plan]
      for(const [i,row] of plan.entries()){
        if(row.state==='done' || row.state==='unchanged')continue
        try{
          const existing=row.account && fresh.find(a=>a.id===row.account?.id)
          if(!row.account && !row.attempted && fresh.some(a=>balanceNameKey(a.name)===balanceNameKey(row.name))){
            next[i]={...row,state:'failed',message:'That account name now exists. Refresh and review it again.'};continue
          }
          if(row.account && (!existing || existing.isArchived || existing.kind!==row.account.kind || existing.name!==row.account.name)){
            next[i]={...row,state:'failed',message:'Account changed. Refresh and review it again.'};continue
          }
          if(existing && existing.currentBalancePaise===row.target){
            onChanged(existing);next[i]={...row,state:'done'};continue
          }
          if(existing && existing.currentBalancePaise!==row.account?.currentBalancePaise){
            next[i]={...row,state:'failed',message:'Balance changed since review. Refresh and review it again.'};continue
          }
          // After an ambiguous result, replay the SAME key/payload. No duplicate create or adjustment.
          next[i]={...row,attempted:true}
          const updated=existing
            ? await reconcileAccountBalance(existing.id,{actualBalancePaise:row.target,
              reason:'Balance snapshot reconciliation',occurredAt:when},row.key)
            : await createManagedAccount({name:row.name,kind:'bank',opening_balance_paise:row.target,
              credit_limit_paise:null,statement_day:null,payment_due_day:null},row.key)
          onChanged(updated)
          next[i]=updated.currentBalancePaise===row.target?{...row,state:'done'}:
            {...row,state:'failed',message:'Returned balance differs. Refresh before changing it again.'}
        }catch{next[i]={...next[i],state:'failed',message:'Could not verify this row. Retry or refresh your accounts.'}}
        finally{setPlan([...next])}
      }
    }catch{setError('Could not verify the saved accounts. No new updates were sent. Try again.')}
    finally{lock.current=false;setSaving(false);onBusy(false)}
  }
  const pending=plan?.filter(r=>r.state==='ready'||r.state==='failed').length??0
  const partial=plan?.some(r=>r.state==='failed')
  return <section aria-label="Paste a balance snapshot" className="mt-4 space-y-3 rounded-2xl border border-moss-200 bg-moss-50 p-4 dark:border-night-border dark:bg-night-raised">
    <h3 className="text-lg font-bold">Paste balances</h3>
    {!plan?<><p className="text-sm">One account per line. Use the saved account name, or start with <strong>New bank:</strong> to add a bank. Unlisted accounts stay as they are.</p>
      <label className="block text-sm font-semibold">Account name | balance in rupees<textarea aria-label="Balance snapshot rows" rows={6} maxLength={8000}
        className="mt-1 w-full rounded-xl border border-line p-3 text-sm dark:bg-night-surface" value={text} onChange={e=>setText(e.target.value)} placeholder={'Everyday Bank | 1250.50\nRewards Card | 290\nNew bank: Savings Bank | 0'}/></label>
      <p className="text-xs">Use today’s balances (India). For a card, 290 means ₹290 owed; use “credit 290” if you overpaid.</p>
      <button className={primary} type="button" onClick={review}>Preview pasted balances</button>
    </>:<>
      <p className="text-sm">Snapshot · <strong>{date}</strong> (India). Existing balances are adjusted, not logged as spending. New banks start with the amount shown.</p>
      <ul className="divide-y divide-line">{plan.map(r=><li key={r.key} className="flex flex-wrap items-baseline justify-between gap-1 py-2 text-sm">
        <span><strong>{r.name}</strong> · {r.state==='done'?'Saved':r.state==='unchanged'?'Already matches':r.state==='failed'?'Not verified':r.account?'Update balance':'Create bank'}</span>
        <span className="tabular-nums">{r.account && r.account.currentBalancePaise!==r.target?describe(r,r.account.currentBalancePaise)+' → ':''}{describe(r,r.target)}</span>
        {r.message && <span className="w-full text-xs">{r.message}</span>}
      </li>)}</ul>
      {partial && <p role="status" className="text-sm">Some rows still need attention. Saved rows won’t be sent again.</p>}
      {!saving && !pending && <p role="status" className="text-sm">Every balance in this snapshot is accounted for.</p>}
      <div className="flex flex-wrap gap-2">{!!pending && <button type="button" className={primary} disabled={saving} onClick={()=>void confirm()}>
        {saving?'Saving balances…':partial?'Retry remaining rows':`Confirm ${pending} ${pending===1?'change':'changes'}`}</button>}
        <button type="button" className={btn} disabled={saving} onClick={()=>{if(!pending){onClose();return}setPlan(null);setError('')}}>{pending?'Back to pasted text':'Done'}</button></div>
    </>}
    {error && <p role="alert" className="text-sm font-semibold">{error}</p>}
  </section>
}
