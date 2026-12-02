import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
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
  it('keeps selection local and only hands the reviewed text to the composer on a separate click',async()=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    const server=vi.spyOn(images,'readScreenshot').mockResolvedValue({kind:'transaction',suggestion:'Paid ₹50 for lunch'})
    const {onUse}=show();const user=await select()
    expect(await screen.findByRole('img')).toBeVisible();expect(server).not.toHaveBeenCalled()
    expect(screen.getByText(/Send the image to Cloudflare Workers AI/)).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Send screenshot'}));expect(await screen.findByText('Paid ₹50 for lunch')).toBeVisible()
    expect(onUse).not.toHaveBeenCalled();await user.click(screen.getByRole('button',{name:'Use these details'}))
    expect(onUse).toHaveBeenCalledExactlyOnceWith('Paid ₹50 for lunch');expect(screen.queryByRole('img')).toBeNull()
  })
  it.each(['balances','clarify','transaction'] as const)('does not overwrite an existing note for %s',async(kind)=>{
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(jpg)
    vi.spyOn(images,'readScreenshot').mockResolvedValue({kind,suggestion:'Fixture suggestion'})
    const {onUse}=show(true);const user=await select()
    await user.click(await screen.findByRole('button',{name:'Send screenshot'}));await screen.findByText('Fixture suggestion')
    if(kind==='transaction'){
      expect(onUse).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button',{name:'Add to message'}))
      expect(onUse).toHaveBeenCalledExactlyOnceWith('My note · Fixture suggestion')
    }
    else expect(screen.queryByRole('button',{name:'Use these details'})).toBeNull()
    if(kind==='balances')expect(screen.getByRole('link',{name:/Accounts & cards/})).toHaveAttribute('href','/settings')
    if(kind!=='transaction')expect(onUse).not.toHaveBeenCalled()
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
