import { useRef, useState } from 'react'
import { isValidTransactionDate } from '../lib/date'
import { formatMoney } from '../lib/money'
import { indiaDate } from '../lib/moneyChat'
import { AppLink } from '../lib/router'
import type { ReceiptRepayment } from '../lib/screenshotPreview'
import type { CaptureAccount, TransactionDraft } from '../types'

type Props = {info:ReceiptRepayment; accounts:CaptureAccount[]; caption?:string; date?:string;
  prepare:(id:string,items:TransactionDraft[])=>Promise<void>; done:()=>void}
const normalize=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const whole=(phrase:string,name:string)=>!!name && (' '+phrase+' ').includes(' '+name+' ')
const generic=new Set(['the','of','a','bank','banking','credit','card','payment','account','cash','wallet','upi'])
function accountHint(accounts:CaptureAccount[],hint:string) {
  const value=normalize(hint)
  const matched=accounts.filter(a=>{
    const name=normalize(a.name)
    const useful=name.split(' ').filter(t=>t && !generic.has(t)).join(' ')
    return useful && (whole(value,name) || whole(value,useful) || (value && whole(name,value) && value.split(' ').some(t=>!generic.has(t))))
  })
  return matched.length===1?String(matched[0].id):''
}
function enteredPaise(value:string):number|null {
  const parts=/^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim())
  return parts?Number(parts[1])*100+Number((parts[2]||'').padEnd(2,'0')):null
}
// Most recent *possible* occurrence, including leap days. This is a shortcut the user
// must tap; its value never becomes part of a draft until the user chooses a year.
function recentYear(month:number,day:number,today:string) {
  const end=Number(today.slice(0,4)),suffix='-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0')
  for(let y=end;y>=end-8;y--){const value=y+suffix;if(value<=today && isValidTransactionDate(value))return String(y)}
  return ''
}
function AccountChoice({label,options,value,set,locked}:{label:string;options:CaptureAccount[];value:string;set:(s:string)=>void;locked:boolean}){
  return <label>{label}<select value={value} disabled={locked} onChange={e=>set(e.target.value)}>
    <option value="">Choose an account</option>{options.map(a=><option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label>
}
function transfer(source:CaptureAccount,card:CaptureAccount,amount:number,date:string):TransactionDraft {
  const merchant='Card repayment · '+card.name
  return {kind:'transfer',merchant,amountPaise:amount,occurredAt:date,category:'Transfer',
    sourceAccountId:source.id,account:source.name,destinationAccountId:card.id,destinationAccount:card.name,
    memberSplits:[],confidence:'review',note:'',sourceText:`Card bill repayment: ${formatMoney(amount)} from ${source.name} to ${card.name} on ${date}`}
}
export function ReceiptRepayment({info,accounts,caption='',date='',prepare,done}:Props){
  const cards=accounts.filter(a=>a.kind==='credit_card'),wallets=accounts.filter(a=>a.kind==='wallet')
  const sources=accounts.filter(a=>a.kind==='bank'||a.kind==='cash'||a.kind==='wallet')
  const methods=[...new Set(info.fundingSources)]
  const bankMethod=(s:string)=>['bank','UPI','debit card'].includes(s)
  const bankWithRail=methods.length===2 && methods.includes('bank') && methods.includes('UPI')
  const multi=info.funding==='multiple' || (methods.length>1 && !bankWithRail)
  const canSplit=methods.length===2 && methods.includes('wallet') && methods.some(bankMethod)
  const split=multi && canSplit
  const method=!multi && methods.length===1?methods[0]:null
  const supported=multi?canSplit:method!=='other'
  const choices=split||bankWithRail||(method && bankMethod(method))?sources.filter(a=>a.kind==='bank')
    :method==='wallet'?wallets:method==='cash'?sources.filter(a=>a.kind==='cash'):sources
  const [card,setCard]=useState(()=>accountHint(cards,info.cardIssuer||''))
  // Use only a server-reviewed caption and a separately reported *funding* bank; the card issuer is never a source hint.
  const [payer,setPayer]=useState(()=>{
    const sourcePhrase=caption.match(/\b(?:from|via|using|through|paid (?:with|by))\s+(?:my\s+)?(.+?)(?:\s+(?:to|for|on)\b|[,;.]|$)/i)?.[1]
      || caption.match(/^\s*(.+?)\s+paid\b/i)?.[1] || ''
    return accountHint(choices.filter(a=>a.kind==='bank'),info.fundingBank||'')
      || (!/\b(?:credit card|cc|wallet|cash)\b/i.test(sourcePhrase)?accountHint(choices.filter(a=>a.kind==='bank'),sourcePhrase):'')
  })
  const [wallet,setWallet]=useState(''),[portion,setPortion]=useState(()=>info.walletPaise!=null?(info.walletPaise/100).toFixed(2):''),[fullDate,setDay]=useState(date),[year,setYear]=useState('')
  const [manualDate,setManualDate]=useState(false)
  const partial=!date && info.printedDay && info.printedMonth ? new Date(Date.UTC(2000,info.printedMonth-1,info.printedDay)).toLocaleDateString('en-IN',{day:'numeric',month:'long',timeZone:'UTC'}) : ''
  const usePrinted=Boolean(partial) && !manualDate
  const day=usePrinted && /^\d{4}$/.test(year) ? year+'-'+String(info.printedMonth).padStart(2,'0')+'-'+String(info.printedDay).padStart(2,'0') : usePrinted?'':fullDate
  const candidate=usePrinted?recentYear(info.printedMonth!,info.printedDay!,indiaDate()):''
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false)
  const attempt=useRef<{id:string;drafts:TransactionDraft[]}|null>(null),inFlight=useRef(false)
  const walletPaid=split?enteredPaise(portion):0
  const bankPaid=walletPaid!=null && walletPaid<=info.amountPaise?info.amountPaise-walletPaid:null
  const dest=cards.find(a=>String(a.id)===card),src=choices.find(a=>String(a.id)===payer),w=wallets.find(a=>String(a.id)===wallet)
  const valid=supported && dest && isValidTransactionDate(day) && day<=indiaDate() && bankPaid!=null && (bankPaid===0 || src) && (walletPaid===0 || w)
  const frozen=busy || failed
  async function submit(){
    if (inFlight.current || !valid || !dest || bankPaid==null) return
    const drafts=[...(bankPaid>0&&src?[transfer(src,dest,bankPaid,day)]:[]),...(walletPaid&&w?[transfer(w,dest,walletPaid,day)]:[])]
    if (!drafts.length) return
    const plan=attempt.current ??= {id:crypto.randomUUID(),drafts}
    inFlight.current=true;setBusy(true)
    try {await prepare(plan.id,plan.drafts);done()}
    catch {setFailed(true)}
    finally {inFlight.current=false;setBusy(false)}
  }
  if(multi && !canSplit) return <p>This receipt uses more than one payment source. Check the amount from each source, then enter a separate transfer to the card for each. Nothing has been recorded.</p>
  if(!supported) return <p>The payment source on this receipt isn’t a supported bank, wallet, or cash account. Check how it was funded before recording it. Nothing has been recorded.</p>
  return <div className="money-repayment-fields">
    <p><strong>{formatMoney(info.amountPaise)}</strong> paid toward a card bill. This reduces what you owe; it is not new spending.</p>
    {split && <><label>How much came from your wallet? (₹)<input inputMode="decimal" value={portion} disabled={frozen} onChange={e=>setPortion(e.target.value)} aria-describedby="wallet-share-help"/>
      <small id="wallet-share-help">If you don’t know, check the payment breakdown first.</small></label>
      <div className="money-actions"><button type="button" disabled={frozen} aria-pressed={portion==='0'} onClick={()=>setPortion('0')}>All from bank</button></div></>}
    {split && portion!=='' && bankPaid==null && <p role="alert">Enter a wallet amount from ₹0 to {formatMoney(info.amountPaise)}, with up to two decimal places.</p>}
    <AccountChoice label="Card you paid off" options={cards} value={card} set={setCard} locked={frozen}/>
    {bankPaid!==0 && <AccountChoice label={split?'Bank you paid from':'Paid from'} options={choices} value={payer} set={setPayer} locked={frozen}/>}
    {!multi && !method && !bankWithRail && <small>Choose the account that paid the full amount. If you split the payment, enter each portion as a separate transfer instead.</small>}
    {split && walletPaid!=null && walletPaid>0 && bankPaid!=null && <>
      <AccountChoice label="Wallet you paid from" options={wallets} value={wallet} set={setWallet} locked={frozen}/>
      {!wallets.length && <p>No wallet is set up yet. Add the wallet you actually used before preparing this split. Don’t substitute a bank account for wallet funds.</p>}
    </>}
    {(!cards.length || !choices.length || (split && !!walletPaid && !wallets.length)) && <AppLink to="/settings">Manage accounts and cards →</AppLink>}
    {usePrinted ? <><label>Which year was {partial}?<input inputMode="numeric" maxLength={4} placeholder="YYYY" value={year} onChange={e=>setYear(e.target.value)} disabled={frozen}/></label>
      <div className="money-actions">{candidate && <button type="button" disabled={frozen} aria-pressed={year===candidate} onClick={()=>setYear(candidate)}>{candidate}</button>}
        <button type="button" disabled={frozen} onClick={()=>setManualDate(true)}>Use a different date</button></div></>
      : <label>Payment date<input type="date" value={fullDate} max={indiaDate()} onChange={e=>setDay(e.target.value)} disabled={frozen}/></label>}
    {split && bankPaid!=null && walletPaid!=null && <p>{formatMoney(bankPaid)} from bank · {formatMoney(walletPaid)} from wallet</p>}
    {failed && <p role="alert">Not all drafts could be verified. Retry these same details; don’t re-enter the payment. Nothing is saved to the ledger by this step.</p>}
    <div className="money-actions"><button type="button" disabled={!valid||busy} onClick={()=>void submit()}>{busy?'Preparing…':failed?'Retry preparing drafts':split && !!walletPaid && !!bankPaid?'Prepare two transfer drafts':'Prepare transfer draft'}</button></div>
  </div>
}
