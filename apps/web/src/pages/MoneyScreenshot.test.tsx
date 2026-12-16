import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import { moneyConsentKey, setMoneyConsent } from '../lib/moneyConsent'
import * as images from '../lib/screenshotPreview'
import { MoneyScreenshot } from './MoneyScreenshot'

const key=moneyConsentKey('fixture-owner','Gemini')!
const jpg=new Blob(['fixture'],{type:'image/jpeg'}), file=new File(['fixture'],'fixture.png',{type:'image/png'})
function show(hasText=false,onUse=vi.fn()){return {onUse,...render(<RouterProvider><MoneyScreenshot consentKey={key} provider="Cloudflare Workers AI" text={hasText?'My note':''} onUse={onUse}>{({picker,send,busy})=><>{picker}<button disabled={busy} onClick={send}>Send screenshot</button></>}</MoneyScreenshot></RouterProvider>)}}
describe('Screenshot review',()=>{
  beforeEach(()=>{
    localStorage.clear();setMoneyConsent(key,true)
    vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:local-only'} static revokeObjectURL(){/* no browser allocation */}})
  })
  afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
  async function select(){
    const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Attach screenshot'}))
    await user.upload(screen.getByLabelText('Choose screenshot'),file)
    return user
  }
  it('keeps a list unsaved until reviewed; sends the edited list and a user-chosen date to the same chat path as paste',async()=>{
    const original='• Market – ₹45 (Grocery | Practice card)\n• Rail – ₹32 (Refund | Practice bank)\nTotal Spending: ₹45\nRefund: ₹32'
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    vi.spyOn(images,'readScreenshot').mockResolvedValue({kind:'expense_list',suggestion:'Review each line.',listText:original})
    const {onUse}=show();const user=await select()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}))
    const compare=await screen.findByRole('button',{name:'Compare with my ledger'})
    expect(compare).toBeDisabled()
    expect(screen.getByLabelText('Entries and printed totals')).toHaveValue(original)
    const edited=original.replaceAll('₹45','₹46')
    fireEvent.change(screen.getByLabelText('Entries and printed totals'),{target:{value:edited}})
    fireEvent.change(screen.getByLabelText('Date of these entries'),{target:{value:'2025-10-01'}})
    expect(onUse).not.toHaveBeenCalled()
    await user.click(compare)
    expect(onUse).toHaveBeenCalledExactlyOnceWith('2025-10-01\n'+edited)
    expect(screen.queryByLabelText('Entries and printed totals')).toBeNull()
  })
  it('keeps selection local and only hands the reviewed text to the composer on a separate click',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const server=vi.spyOn(images,'readScreenshot').mockResolvedValue({kind:'transaction',suggestion:'Paid ₹50 for lunch',occurredOn:'2025-02-28'})
    const {onUse}=show();const user=await select()
    expect(await screen.findByRole('img')).toBeVisible();expect(server).not.toHaveBeenCalled()
    expect(screen.getByText(/Send the image to Cloudflare Workers AI/)).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}));expect(await screen.findByText('Paid ₹50 for lunch')).toBeVisible()
    expect(screen.getByLabelText('Payment date')).toHaveValue('2025-02-28')
    expect(onUse).not.toHaveBeenCalled();await user.click(screen.getByRole('button',{name:'Prepare transaction draft'}))
    expect(onUse).toHaveBeenCalledExactlyOnceWith('Paid ₹50 for lunch on 2025-02-28');expect(screen.queryByRole('img')).toBeNull()
  })
  it.each(['balances','clarify','transaction'] as const)('does not overwrite an existing note for %s',async(kind)=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const read=vi.spyOn(images,'readScreenshot').mockResolvedValue({kind,suggestion:'Fixture suggestion',captionContext:'My note'})
    const {onUse}=show(true);const user=await select()
    await user.click(await screen.findByRole('button',{name:'Send screenshot'}));await screen.findByText('Fixture suggestion')
    expect(read).toHaveBeenCalledWith(jpg,expect.any(AbortSignal),'Cloudflare Workers AI','My note')
    expect(screen.getByRole('button',{name:'Send screenshot'})).toBeDisabled()
    if(kind==='transaction'){
      expect(onUse).not.toHaveBeenCalled()
      expect(screen.getByText(/No clear payment date/)).toBeVisible()
      expect(screen.getByRole('button',{name:'Prepare transaction draft'})).toBeDisabled()
      fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:'2025-12-01'}})
      await user.click(screen.getByRole('button',{name:'Prepare transaction draft'}))
      expect(onUse).toHaveBeenCalledExactlyOnceWith('My note · Fixture suggestion on 2025-12-01')
    }
    else expect(screen.queryByRole('button',{name:'Prepare transaction draft'})).toBeNull()
    if(kind==='balances')expect(screen.getByRole('link',{name:/Accounts & cards/})).toHaveAttribute('href','/settings')
    if(kind!=='transaction')expect(onUse).not.toHaveBeenCalled()
  })
  it('opens the local original without uploading, can zoom and restores focus on close',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const read=vi.spyOn(images,'readScreenshot')
    show(); const user=await select(),trigger=await screen.findByRole('button',{name:'View original screenshot'})
    const dialog=document.querySelector('dialog')!
    // jsdom does not implement the native top layer.
    dialog.showModal=()=>dialog.setAttribute('open','')
    dialog.close=()=>{dialog.removeAttribute('open');dialog.dispatchEvent(new Event('close'))}
    await user.click(trigger)
    expect(screen.getByRole('dialog',{name:'Original screenshot'})).toBeVisible()
    const zoom=screen.getByRole('button',{name:'Actual size'})
    await user.click(zoom);expect(zoom).toHaveAttribute('aria-pressed','true')
    await user.click(screen.getByRole('button',{name:'Close original screenshot'}))
    expect(trigger).toHaveFocus();expect(read).not.toHaveBeenCalled()
  })
  it('re-reads the same image without its conflicting caption and excludes it from the downstream draft',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const read=vi.spyOn(images,'readScreenshot').mockResolvedValueOnce({kind:'clarify',suggestion:'The amounts differ.'})
      .mockResolvedValueOnce({kind:'transaction',suggestion:'Paid ₹32',occurredOn:'2025-05-09',captionContext:'stale content'})
    const {onUse}=show(true);const user=await select()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}))
    await user.click(await screen.findByRole('button',{name:'Read screenshot without message'}))
    await screen.findByText(/original message is not included/)
    expect(read.mock.calls.map(c=>[c[0],c[3]])).toEqual([[jpg,'My note'],[jpg,'']])
    await user.click(screen.getByRole('button',{name:'Prepare transaction draft'}))
    expect(onUse).toHaveBeenCalledExactlyOnceWith('Paid ₹32 on 2025-05-09')
  })
  it('discards a removed image and ignores its late answer, even if the provider completes',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    let resolve!: (value:images.ImageSuggestion)=>void
    const server=vi.spyOn(images,'readScreenshot').mockImplementation(()=>new Promise(r=>{resolve=r}))
    show();const user=await select();await user.click(await screen.findByRole('button',{name:'Send screenshot'}))
    await user.click(screen.getByRole('button',{name:'Remove image'}));expect(server.mock.calls[0][1].aborted).toBe(true)
    await act(async()=>resolve({kind:'transaction',suggestion:'Stale amount'}))
    expect(screen.queryByText('Stale amount')).not.toBeInTheDocument()
  })
  it('can retry a failed preview and select the same image again without posting or adopting an amount',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const server=vi.spyOn(images,'readScreenshot').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({kind:'transaction',suggestion:'Possible ₹85 on 1 December; check the receipt'})
    const {onUse}=show();const user=await select()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was saved')
    expect(screen.getByRole('img')).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}))
    expect(await screen.findByText(/Possible ₹85/)).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Remove image'}))
    await user.upload(screen.getByLabelText('Choose screenshot'),file)
    expect(await screen.findByRole('img')).toBeVisible()
    expect(server).toHaveBeenCalledTimes(2)
    expect(onUse).not.toHaveBeenCalled()
    expect(screen.queryByText(/Possible ₹85/)).not.toBeInTheDocument()
  })
  it('never uploads if local preparation fails, or returns sensitive provider errors',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockRejectedValueOnce(new Error('sensitive filename')).mockResolvedValue(jpg)
    const read=vi.spyOn(images,'readScreenshot').mockRejectedValue(new Error('sensitive provider response'))
    show();const user=await select();expect(await screen.findByRole('alert')).toHaveTextContent('PNG or JPEG')
    expect(read).not.toHaveBeenCalled();await user.upload(screen.getByLabelText('Choose screenshot'),file)
    await user.click(await screen.findByRole('button',{name:'Send screenshot'}))
    await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Nothing was saved'))
    expect(screen.queryByText(/sensitive/)).toBeNull()
  })
})
