import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Paperclip, X } from 'lucide-react'
import { useRouter } from '../lib/router'
import { READABLE_IMAGE_TYPES, prepareScreenshot, readScreenshot, type ImageSuggestion } from '../lib/screenshotPreview'
import { moneyConsentEnabled } from '../lib/moneyConsent'

export type AttachmentControls = { picker: ReactNode; send?: () => void; busy: boolean }
type Props = { consentKey: string; defaultOn?: boolean; provider: string; text: string; onUse: (text:string) => void; children: (controls: AttachmentControls) => ReactNode }
export function MoneyScreenshot({ consentKey, defaultOn = false, provider, text, onUse, children }: Props) {
  const {navigate}=useRouter()
  const [prepared,setPrepared] = useState<{blob:Blob;url:string}|null>(null)
  const [result,setResult] = useState<ImageSuggestion|null>(null), [error,setError] = useState('')
  const [phase,setPhase] = useState<'idle'|'preparing'|'reading'>('idle')
  const version = useRef(0), inflight = useRef<AbortController|null>(null), preview = useRef<string|null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const allowed = () => moneyConsentEnabled(consentKey, defaultOn)
  function discard() {
    version.current++; inflight.current?.abort(); inflight.current=null
    if(preview.current) URL.revokeObjectURL(preview.current)
    preview.current=null
  }
  useEffect(()=>discard,[])
  function reset(){discard();setPrepared(null);setResult(null);setError('');setPhase('idle')}
  async function select(file:File) {
    reset();const turn=version.current;setPhase('preparing')
    try {
      const blob=await prepareScreenshot(file)
      if(turn!==version.current || !allowed()) return
      preview.current=URL.createObjectURL(blob);setPrepared({blob,url:preview.current})
    } catch {if(turn===version.current)setError('Choose a PNG or JPEG under 10 MB. If the picture is very large, crop it first.')}
    finally {if(turn===version.current)setPhase('idle')}
  }
  async function read() {
    if(!prepared || inflight.current || !allowed()) return
    const turn=version.current, ctrl=new AbortController();inflight.current=ctrl;setError('');setPhase('reading')
    try {
      const next=await readScreenshot(prepared.blob,ctrl.signal,provider)
      if(turn===version.current && !ctrl.signal.aborted && allowed())setResult(next)
    } catch {if(turn===version.current && !ctrl.signal.aborted)setError('This screenshot couldn’t be read. Try again or type the details. Nothing was saved.')}
    finally {if(turn===version.current){inflight.current=null;setPhase('idle')}}
  }
  const note = result ? [text.trim(), result.suggestion].filter(Boolean).join(' · ') : ''
  const attach = <button className="money-attach" type="button" aria-label="Attach screenshot" title="Attach screenshot" onClick={()=>picker.current?.click()}><Paperclip size={20} aria-hidden="true"/></button>
  return <div className="money-screenshot">
    <input ref={picker} hidden type="file" accept={READABLE_IMAGE_TYPES} aria-label="Choose screenshot" onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void select(file)}}/>
    {phase==='preparing' && <p role="status">Preparing your screenshot…</p>}
    {prepared && <div className="money-attachment-chip">
      <img src={prepared.url} width={48} height={48} alt="Attached screenshot"/>
      <div><strong>Screenshot attached</strong><small>{phase==='reading'?'Reading your screenshot…':result?'Preview ready':`Send the image to ${provider} to read it. Your message stays here.`}</small></div>
      <button aria-label="Remove image" title="Remove image" type="button" onClick={reset}><X size={18} aria-hidden="true"/></button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="money-tool-result" aria-live="polite"><h3>{result.kind==='balances'?'Balance details to check':result.kind==='transaction'?'Payment details':'More detail needed'}</h3>
      <p>{result.suggestion}</p>
      {result.kind==='transaction' && <>{note.length>1200 && <p>Shorten your message before adding the suggestion.</p>}
        {!!result.receipt?.matches?.length && <div className="money-warning"><strong>Already logged?</strong>
          <p>These saved expenses have the same amount and payment date. They could be separate purchases.</p>
          {result.receipt.matches.map(m=><button className="money-source" type="button" key={m.id} onClick={()=>navigate('/transactions',{selectedTransactionId:m.id})}>View saved expense: {m.label}</button>)}
        </div>}
        {result.receipt && !result.receipt.matches && <p>Couldn’t check for a matching expense. Check your ledger before saving.</p>}
        {!result.receipt && <p className="money-muted">No duplicate check for this preview. Check the payment date and your ledger before saving.</p>}
        <div className="money-actions"><button type="button" disabled={note.length>1200} onClick={()=>{if(note.length<=1200 && allowed()){onUse(note);reset()}}}>{result.receipt?.matches?.length?'Continue as a separate purchase':text.trim()?'Add to message':'Use these details'}</button></div></>}
      {result.kind==='balances' && <><p>Review your bank or card balances before saving. This won’t add an expense.</p><button type="button" onClick={()=>navigate('/settings',{openBalanceReview:true})}>Review account balances</button></>}
      {result.kind==='clarify' && <p>Choose another image or type the details in your message.</p>}
    </div>}
    {children({picker:attach,send:prepared && !result ? ()=>void read() : undefined,busy:phase!=='idle'})}
  </div>
}
