import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ImageOff, Paperclip, X } from 'lucide-react'
import { AppLink } from '../lib/router'
import { READABLE_IMAGE_TYPES, prepareScreenshot, readScreenshot, type ImageSuggestion } from '../lib/screenshotPreview'
import { moneyConsentEnabled } from '../lib/moneyConsent'
import { isValidTransactionDate } from '../lib/date'
import { ReceiptRepayment } from './ReceiptRepayment'
import type { CaptureAccount, TransactionDraft } from '../types'
import './moneyScreenshot.css'

export type AttachmentControls = { picker: ReactNode; send?: () => void; busy: boolean }
function DiaryReview({list,onUse}:{list:string;onUse:(message:string)=>void}){
  const [rows,setRows]=useState(list), [day,setDay]=useState('')
  const message=day+'\n'+rows.trim()
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
  const latest=['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-')
  const valid=isValidTransactionDate(day) && day<=latest && rows.trim().split('\n').filter(s=>s.trim()).length>=2 && message.length<=2000
  return <div className="money-diary-review">
    <label className="money-receipt-date">Date of these entries<input type="date" value={day} max={latest} required onChange={e=>setDay(e.target.value)}/></label>
    <small>Choose the day the entries happened. “Today” in a screenshot may mean a different day.</small>
    <label>Entries and printed totals<textarea rows={7} value={rows} maxLength={1960} onChange={e=>setRows(e.target.value)}/></label>
    <div className="money-actions"><button type="button" disabled={!valid} onClick={()=>{if(valid)onUse(message)}}>Compare with my ledger</button></div>
  </div>
}
export function ScreenshotUnavailable({reason,children}:{reason:string; children:(controls:AttachmentControls)=>ReactNode}) {
  const [open,setOpen]=useState(false)
  return <>{open && <p id="money-image-eligibility" className="money-muted" role="status">{reason}</p>}{children({busy:false,picker:<button type="button" className="money-attach" aria-label="Screenshot upload availability" title="Screenshot upload availability" aria-expanded={open} aria-controls={open?'money-image-eligibility':undefined} onClick={()=>setOpen(v=>!v)}><ImageOff size={19} aria-hidden="true"/></button>})}</>
}
type Props = { consentKey: string; defaultOn?: boolean; provider: string; text: string; accounts?:CaptureAccount[]; onPrepareTransfers?:(id:string,drafts:TransactionDraft[])=>Promise<void>; onUse: (text:string) => void; children: (controls: AttachmentControls) => ReactNode }
export function MoneyScreenshot({ consentKey, defaultOn = false, provider, text, accounts=[], onPrepareTransfers, onUse, children }: Props) {
  const [prepared,setPrepared] = useState<{blob:Blob;url:string}|null>(null)
  const [review,setResult] = useState<{input:string;imageOnly:boolean;result:ImageSuggestion}|null>(null), [error,setError] = useState('')
  const caption=text.trim(), result=review?.input===caption ? review.result : null
  const [phase,setPhase] = useState<'idle'|'preparing'|'reading'>('idle')
  const [paymentDate,setPaymentDate] = useState(''), [actualSize,setActualSize] = useState(false)
  const viewer=useRef<HTMLDialogElement>(null), originalButton=useRef<HTMLButtonElement>(null)
  const version = useRef(0), inflight = useRef<AbortController|null>(null), preview = useRef<string|null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const allowed = () => moneyConsentEnabled(consentKey, defaultOn)
  function discard() {
    version.current++; inflight.current?.abort(); inflight.current=null
    if(preview.current) URL.revokeObjectURL(preview.current)
    preview.current=null
  }
  useEffect(()=>discard,[])
  function reset(){discard();setPrepared(null);setResult(null);setError('');setPaymentDate('');setActualSize(false);setPhase('idle')}
  async function select(file:File) {
    reset();const turn=version.current;setPhase('preparing')
    try {
      const blob=await prepareScreenshot(file)
      if(turn!==version.current || !allowed()) return
      // The original is for on-device inspection only. Only the prepared JPEG can be sent.
      preview.current=URL.createObjectURL(file);setPrepared({blob,url:preview.current})
    } catch {if(turn===version.current)setError('Choose a PNG or JPEG under 10 MB. If the picture is very large, crop it first.')}
    finally {if(turn===version.current)setPhase('idle')}
  }
  async function read(imageOnly=false) {
    if(!prepared || inflight.current || !allowed()) return
    const turn=version.current, ctrl=new AbortController();inflight.current=ctrl;setError('');setPhase('reading')
    try {
      const next=await readScreenshot(prepared.blob,ctrl.signal,provider,imageOnly?'':caption)
      if(turn===version.current && !ctrl.signal.aborted && allowed()){setResult({input:caption,imageOnly,result:next});setPaymentDate(next.occurredOn ?? '')}
    } catch (failure) {if(turn===version.current && !ctrl.signal.aborted){
      const reference=failure instanceof Error ? /Reference: ([a-f0-9-]{36})\./i.exec(failure.message)?.[1] : null
      const message=failure instanceof Error && /took too long/i.test(failure.message)
        ? 'The screenshot reader took too long. Retry with the same image or paste the list. Nothing was saved.'
        : 'This screenshot couldn’t be read. Try again or type the details. Nothing was saved.'
      setError(reference ? message+' Reference: '+reference : message)
    }}
    finally {if(turn===version.current){inflight.current=null;setPhase('idle')}}
  }
  const dateValid=isValidTransactionDate(paymentDate)
  const reviewedCaption=review?.imageOnly ? undefined : result?.captionContext
  const note = result && dateValid ? [reviewedCaption, result.suggestion+' on '+paymentDate].filter(Boolean).join(' · ') : ''
  const attach = <button className="money-attach" type="button" aria-label="Attach screenshot" title="Attach screenshot" onClick={()=>picker.current?.click()}><Paperclip size={20} aria-hidden="true"/></button>
  return <div className="money-screenshot">
    <input ref={picker} hidden type="file" accept={READABLE_IMAGE_TYPES} aria-label="Choose screenshot" onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void select(file)}}/>
    {phase==='preparing' && <p role="status">Preparing your screenshot…</p>}
    {prepared && <div className="money-attachment-chip">
      <button type="button" ref={originalButton} className="money-open-image" aria-label="View original screenshot" aria-haspopup="dialog" onClick={()=>{setActualSize(false);viewer.current?.showModal()}}><img src={prepared.url} width={48} height={48} alt="Attached screenshot"/></button>
      <div><strong>Screenshot attached</strong><small>{phase==='reading'?'Reading your screenshot…':result?'Tap the image to check the original.':`Send the image${caption?' and your message':''} to ${provider} to read it.`}</small></div>
      <button aria-label="Remove image" title="Remove image" type="button" onClick={reset}><X size={18} aria-hidden="true"/></button>
    </div>}
    {prepared && <dialog ref={viewer} className="money-original-image" aria-labelledby="money-original-title" onClose={()=>originalButton.current?.focus({preventScroll:true})}>
      <header><h2 id="money-original-title">Original screenshot</h2><button type="button" aria-label="Close original screenshot" onClick={()=>viewer.current?.close()}><X size={20} aria-hidden="true"/></button></header>
      <div className="money-original-canvas" tabIndex={0} role="region" aria-label="Original image, scroll to inspect" data-actual={actualSize}><img src={prepared.url} alt="Full original screenshot you selected"/></div>
      <footer><span>The original stays on this device. Send shares a resized copy.</span><button type="button" aria-pressed={actualSize} onClick={()=>setActualSize(v=>!v)}>Actual size</button></footer>
    </dialog>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="money-tool-result" aria-live="polite"><h3>{result.kind==='expense_list'?'Review your expense list':result.kind==='card_repayment'?'Credit card repayment':result.kind==='balances'?'Balance details to check':result.kind==='transaction'?'Payment details':'More detail needed'}</h3>
      {review?.imageOnly && <small>Using the screenshot only. Your original message is not included.</small>}
      <p>{result.suggestion}</p>
      {result.kind==='expense_list' && <DiaryReview list={result.listText} onUse={message=>{if(allowed()){onUse(message);reset()}}}/>}
      {result.reviewPaymentAccount && <p>I could read the receipt but couldn’t verify which card paid. Check the payment account in the draft.</p>}
      {result.kind==='card_repayment' && (onPrepareTransfers
        ? <ReceiptRepayment info={result.repayment} caption={reviewedCaption} date={result.occurredOn} accounts={accounts} prepare={async(id,drafts)=>{if(!allowed()) throw new Error('Unavailable');await onPrepareTransfers(id,drafts)}} done={reset}/>
        : <p>Open Money Chat to prepare this as a transfer to the card, not a purchase.</p>)}
      {result.kind==='transaction' && <><label className="money-receipt-date">Payment date<input type="date" value={paymentDate} onChange={e=>setPaymentDate(e.target.value)} aria-describedby="money-receipt-date-help" required/></label>
        <p id="money-receipt-date-help">{result.occurredOn?'Check that this is the day you paid.':'No clear payment date was found. Choose when you paid.'}</p>
        {note.length>1200 && <p>Shorten your message before adding the suggestion.</p>}
        <div className="money-actions"><button type="button" disabled={!dateValid || note.length>1200} onClick={()=>{if(dateValid && note.length<=1200 && allowed()){onUse(note);reset()}}}>Prepare transaction draft</button></div></>}
      {result.kind==='balances' && <><p>This is a balance, not a purchase. In Accounts &amp; cards, choose <strong>Update all balances</strong> and review the amounts before saving.</p><AppLink to="/settings">Open Accounts &amp; cards →</AppLink></>}
      {result.kind==='clarify' && <><p>Edit your message and send again, or remove the screenshot to use text only.</p>
        {caption && !review?.imageOnly && <div className="money-actions"><button type="button" disabled={phase!=='idle'} onClick={()=>void read(true)}>Read screenshot without message</button></div>}</>}
    </div>}
    {children({picker:attach,send:prepared ? ()=>{if(!result) void read()} : undefined,busy:phase!=='idle' || Boolean(result)})}
  </div>
}
