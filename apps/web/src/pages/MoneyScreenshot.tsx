import { useEffect, useRef, useState } from 'react'
import { AppLink } from '../lib/router'
import { READABLE_IMAGE_TYPES, prepareScreenshot, readScreenshot, type ImageSuggestion } from '../lib/screenshotPreview'
import { moneyConsentEnabled } from '../lib/moneyConsent'

type Props = { consentKey: string; provider: string; hasText: boolean; onUse: (text:string) => void }
export function MoneyScreenshot({ consentKey, provider, hasText, onUse }: Props) {
  const [prepared,setPrepared] = useState<{blob:Blob;url:string}|null>(null)
  const [result,setResult] = useState<ImageSuggestion|null>(null), [error,setError] = useState('')
  const [phase,setPhase] = useState<'idle'|'preparing'|'reading'>('idle')
  const version = useRef(0), inflight = useRef<AbortController|null>(null), preview = useRef<string|null>(null)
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
      if(turn!==version.current || !moneyConsentEnabled(consentKey)) return
      preview.current=URL.createObjectURL(blob);setPrepared({blob,url:preview.current})
    } catch {if(turn===version.current)setError('Choose a PNG or JPEG under 10 MB. If the picture is very large, crop it first.')}
    finally {if(turn===version.current)setPhase('idle')}
  }
  async function read() {
    if(!prepared || inflight.current || !moneyConsentEnabled(consentKey)) return
    const turn=version.current, ctrl=new AbortController();inflight.current=ctrl;setError('');setPhase('reading')
    try {
      const next=await readScreenshot(prepared.blob,ctrl.signal,provider)
      if(turn===version.current && !ctrl.signal.aborted && moneyConsentEnabled(consentKey))setResult(next)
    } catch {if(turn===version.current && !ctrl.signal.aborted)setError('This screenshot couldn’t be read. Try again or type the details. Nothing was saved.')}
    finally {if(turn===version.current){inflight.current=null;setPhase('idle')}}
  }
  return <details className="money-companion money-screenshot" onToggle={e=>{if(!e.currentTarget.open)reset()}}>
    <summary>Read a screenshot</summary>
    <p>Choose a payment or balance screenshot. Crop out anything you don’t want to share. Nothing leaves this browser until you select <strong>Read screenshot</strong>.</p>
    {!prepared && <label className="money-image-picker">Choose image <span>PNG or JPEG · up to 10 MB</span>
      <input type="file" accept={READABLE_IMAGE_TYPES} aria-label="Choose screenshot" onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void select(file)}}/>
    </label>}
    {phase==='preparing' && <p role="status">Preparing the preview on this device…</p>}
    {prepared && <><img className="money-image-preview" src={prepared.url} alt="Your selected screenshot, before saving anything"/>
      {!result && <p>Reading sends this image to {provider}. Check the suggestion before using it.</p>}
      <div className="money-actions">{!result && <button type="button" disabled={phase==='reading'} onClick={()=>void read()}>Read screenshot</button>}
        <button type="button" onClick={reset}>Remove image</button></div></>}
    {phase==='reading' && <p role="status">Reading the screenshot…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="money-tool-result" aria-live="polite"><h3>{result.kind==='balances'?'Balance details to check':result.kind==='transaction'?'Suggested money note':'More detail needed'}</h3>
      <p>{result.suggestion}</p>
      {result.kind==='transaction' && <>{hasText && <p>Finish or clear your current note first.</p>}
        <div className="money-actions"><button type="button" disabled={hasText} onClick={()=>{if(!hasText && moneyConsentEnabled(consentKey)){onUse(result.suggestion);reset()}}}>Use as editable note</button></div></>}
      {result.kind==='balances' && <><p>This is a balance, not a purchase. In Accounts &amp; cards, choose <strong>Update all balances</strong> and review the amounts before saving.</p><AppLink to="/settings">Open Accounts &amp; cards →</AppLink></>}
      {result.kind==='clarify' && <p>Choose another image or type the details in your note.</p>}
    </div>}
  </details>
}
