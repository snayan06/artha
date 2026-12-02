import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ImageOff, Paperclip, X } from 'lucide-react'
import { AppLink } from '../lib/router'
import { READABLE_IMAGE_TYPES, prepareScreenshot, readScreenshot, type ImageSuggestion } from '../lib/screenshotPreview'
import { moneyConsentEnabled } from '../lib/moneyConsent'
import { isValidTransactionDate } from '../lib/date'
import './moneyScreenshot.css'

export type AttachmentControls = { picker: ReactNode; send?: () => void; busy: boolean }
export function ScreenshotUnavailable({reason,children}:{reason:string; children:(controls:AttachmentControls)=>ReactNode}) {
  const [open,setOpen]=useState(false)
  return <>{open && <p id="money-image-eligibility" className="money-muted" role="status">{reason}</p>}{children({busy:false,picker:<button type="button" className="money-attach" aria-label="Screenshot upload availability" title="Screenshot upload availability" aria-expanded={open} aria-controls={open?'money-image-eligibility':undefined} onClick={()=>setOpen(v=>!v)}><ImageOff size={19} aria-hidden="true"/></button>})}</>
}
type Props = { consentKey: string; defaultOn?: boolean; provider: string; text: string; onUse: (text:string) => void; children: (controls: AttachmentControls) => ReactNode }
export function MoneyScreenshot({ consentKey, defaultOn = false, provider, text, onUse, children }: Props) {
  const [prepared,setPrepared] = useState<{blob:Blob;url:string}|null>(null)
  const [result,setResult] = useState<ImageSuggestion|null>(null), [error,setError] = useState('')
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
  async function read() {
    if(!prepared || inflight.current || !allowed()) return
    const turn=version.current, ctrl=new AbortController();inflight.current=ctrl;setError('');setPhase('reading')
    try {
      const next=await readScreenshot(prepared.blob,ctrl.signal,provider)
      if(turn===version.current && !ctrl.signal.aborted && allowed()){setResult(next);setPaymentDate(next.occurredOn ?? '')}
    } catch {if(turn===version.current && !ctrl.signal.aborted)setError('This screenshot couldn’t be read. Try again or type the details. Nothing was saved.')}
    finally {if(turn===version.current){inflight.current=null;setPhase('idle')}}
  }
  const dateValid=isValidTransactionDate(paymentDate)
  const note = result && dateValid ? [text.trim(), result.suggestion+' on '+paymentDate].filter(Boolean).join(' · ') : ''
  const attach = <button className="money-attach" type="button" aria-label="Attach screenshot" title="Attach screenshot" onClick={()=>picker.current?.click()}><Paperclip size={20} aria-hidden="true"/></button>
  return <div className="money-screenshot">
    <input ref={picker} hidden type="file" accept={READABLE_IMAGE_TYPES} aria-label="Choose screenshot" onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void select(file)}}/>
    {phase==='preparing' && <p role="status">Preparing your screenshot…</p>}
    {prepared && <div className="money-attachment-chip">
      <button type="button" ref={originalButton} className="money-open-image" aria-label="View original screenshot" aria-haspopup="dialog" onClick={()=>{setActualSize(false);viewer.current?.showModal()}}><img src={prepared.url} width={48} height={48} alt="Attached screenshot"/></button>
      <div><strong>Screenshot attached</strong><small>{phase==='reading'?'Reading your screenshot…':result?'Tap the image to check the original.':`Send the image to ${provider} to read it. Your message stays here.`}</small></div>
      <button aria-label="Remove image" title="Remove image" type="button" onClick={reset}><X size={18} aria-hidden="true"/></button>
    </div>}
    {prepared && <dialog ref={viewer} className="money-original-image" aria-labelledby="money-original-title" onClose={()=>originalButton.current?.focus({preventScroll:true})}>
      <header><h2 id="money-original-title">Original screenshot</h2><button type="button" aria-label="Close original screenshot" onClick={()=>viewer.current?.close()}><X size={20} aria-hidden="true"/></button></header>
      <div className="money-original-canvas" tabIndex={0} role="region" aria-label="Original image, scroll to inspect" data-actual={actualSize}><img src={prepared.url} alt="Full original screenshot you selected"/></div>
      <footer><span>The original stays on this device. Send shares a resized copy.</span><button type="button" aria-pressed={actualSize} onClick={()=>setActualSize(v=>!v)}>Actual size</button></footer>
    </dialog>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="money-tool-result" aria-live="polite"><h3>{result.kind==='balances'?'Balance details to check':result.kind==='transaction'?'Payment details':'More detail needed'}</h3>
      <p>{result.suggestion}</p>
      {result.kind==='transaction' && <><label className="money-receipt-date">Payment date<input type="date" value={paymentDate} onChange={e=>setPaymentDate(e.target.value)} aria-describedby="money-receipt-date-help" required/></label>
        <p id="money-receipt-date-help">{result.occurredOn?'Check the date against the original screenshot.':'No clear payment date was found. Choose when you paid.'}</p>
        {note.length>1200 && <p>Shorten your message before adding the suggestion.</p>}
        <div className="money-actions"><button type="button" disabled={!dateValid || note.length>1200} onClick={()=>{if(dateValid && note.length<=1200 && allowed()){onUse(note);reset()}}}>{text.trim()?'Add to message':'Use these details'}</button></div></>}
      {result.kind==='balances' && <><p>This is a balance, not a purchase. In Accounts &amp; cards, choose <strong>Update all balances</strong> and review the amounts before saving.</p><AppLink to="/settings">Open Accounts &amp; cards →</AppLink></>}
      {result.kind==='clarify' && <p>Choose another image or type the details in your message.</p>}
    </div>}
    {children({picker:attach,send:prepared && !result ? ()=>void read() : undefined,busy:phase!=='idle'})}
  </div>
}
