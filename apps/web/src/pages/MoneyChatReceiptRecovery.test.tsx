import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as diary from '../lib/moneyChat'
import * as images from '../lib/screenshotPreview'
import { RouterProvider } from '../lib/router'
import type { CaptureContext } from '../types'
import { MoneyChatPage } from './MoneyChatPage'

const context:CaptureContext={accounts:[
  {id:'bank',name:'Birch Bank •• 0042',kind:'bank'},
  {id:'card',name:'Cedar card',kind:'credit_card'},
  {id:'wallet',name:'Pocket',kind:'wallet'}
],categories:[]}
const rows=new Map<string,diary.DiaryRow>()
const mount=()=>render(<RouterProvider><MoneyChatPage ownerId="repayment-recovery-test" context={context}
  members={[]} onConfirmed={()=>{}} onAccountChanged={()=>{}}/></RouterProvider>)
const plan=(bank='bank')=>({format:'receipt-transfers-v1',legs:[
  {sourceAccountId:bank,destinationAccountId:'card',account:'Birch Bank •• 0042',destinationAccount:'Cedar card',amountPaise:900,occurredAt:'2025-05-09'},
  {sourceAccountId:'wallet',destinationAccountId:'card',account:'Pocket',destinationAccount:'Cedar card',amountPaise:100,occurredAt:'2025-05-09'}]})
const base:diary.DiaryRow={id:'a47a8500-0000-4000-8000-000000000000',status:'pending',version:2,
  created_at:'2025-06-01T12:00:00Z',updated_at:'2025-06-01T12:00:00Z',text:'Prepare card repayment from screenshot',
  reply:null,draft:null,receipt_id:null}
let cutAt:'plan'|'wallet'|null
async function startReceipt(){
  const page=mount()
  await screen.findByRole('textbox',{name:'Payment or question'})
  fireEvent.change(await screen.findByLabelText('Choose screenshot'),{target:{files:[new File(['fixture'],'receipt.png',{type:'image/png'})]}})
  await userEvent.click(await screen.findByRole('button',{name:'Send screenshot'}))
  await userEvent.selectOptions(await screen.findByRole('combobox',{name:'Wallet you paid from'}),'wallet')
  await userEvent.click(screen.getByRole('button',{name:'Prepare two transfer drafts'}))
  await screen.findByText(/Not all drafts could be verified/)
  return page
}
describe('restarting interrupted card repayments',()=>{
  beforeAll(()=>{if(!crypto.subtle) Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true})})
  beforeEach(()=>{
    rows.clear();cutAt=null;window.history.replaceState(null,'','/money');localStorage.clear()
    vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:receipt'} static revokeObjectURL(){}})
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(new Blob(['fixture'],{type:'image/jpeg'}))
    vi.spyOn(images,'readScreenshot').mockResolvedValue({kind:'card_repayment',suggestion:'Card repayment',occurredOn:'2025-05-09',
      repayment:{funding:'multiple',amountPaise:1000,cardIssuer:'Cedar',fundingBank:'Birch',fundingSources:['wallet','UPI'],walletPaise:100}})
    vi.spyOn(diary,'getMoneyAgentStatus').mockResolvedValue({configured:true,image_preview:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'fixture'})
    vi.spyOn(diary,'listDiary').mockImplementation(async()=>({items:[...rows.values()].reverse(),has_more:false}))
    vi.spyOn(diary,'addDiary').mockImplementation(async(id,text)=>{
      const existing=rows.get(id)
      if(existing){if(existing.text!==text)throw new Error('different content');return existing}
      const r={...base,id,text,version:1};rows.set(id,r);return r
    })
    vi.spyOn(diary,'getDiary').mockImplementation(async(id)=>rows.get(id)!)
    vi.spyOn(diary,'patchDiary').mockImplementation(async(r,status,draft,reply)=>{
      if(cutAt==='plan' && r.text===base.text || cutAt==='wallet' && r.text.includes('from Pocket'))throw new Error('offline')
      if(rows.get(r.id)?.version!==r.version)throw new Error('changed')
      const next={...r,version:r.version+1,status,draft,reply};rows.set(r.id,next);return next
    })
    vi.spyOn(diary,'runMoneyAgent').mockRejectedValue(new Error('must not parse a repayment'))
    vi.spyOn(diary,'confirmDiary').mockRejectedValue(new Error('preparation never confirms'))
  })
  afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
  it('persists no children before the durable plan, and labels an interrupted parent shell without an expense action',async()=>{
    cutAt='plan'
    const page=await startReceipt();expect(rows.size).toBe(1)
    page.unmount();mount()
    expect(await screen.findByText(/No transfers were prepared from this request/)).toBeVisible()
    expect(screen.queryByRole('button',{name:'Add transaction details'})).toBeNull()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
  it('after refresh reuses both child IDs, repairs a blank child and never overwrites another device’s confirmed leg',async()=>{
    cutAt='wallet'
    const page=await startReceipt()
    const [parent,bank,wallet]=[...rows.values()]
    expect(rows.size).toBe(3);expect(parent.draft).toEqual(plan())
    expect(bank.draft).toMatchObject({format:'review-v1',receiptParent:parent.id,value:{kind:'transfer',amountPaise:900}})
    expect(wallet.draft).toBeNull()
    const confirmed={...bank,status:'confirmed' as const,version:bank.version+1,draft:{kind:'transfer'},receipt_id:'synthetic-transfer'}
    rows.set(bank.id,confirmed)
    page.unmount();cutAt=null;mount()
    await userEvent.click(await screen.findByRole('button',{name:'Continue preparing repayment'}))
    await screen.findByText(/Previously reviewed entries were not changed/)
    expect([...rows.keys()]).toEqual([parent.id,bank.id,wallet.id])
    expect(rows.get(parent.id)?.status).toBe('answered')
    expect(rows.get(bank.id)).toEqual(confirmed)
    expect(rows.get(wallet.id)?.draft).toMatchObject({format:'review-v1',receiptParent:parent.id,value:{kind:'transfer',amountPaise:100}})
    expect(screen.getAllByRole('button',{name:'Review transfer'})).toHaveLength(1)
    expect(diary.confirmDiary).not.toHaveBeenCalled();expect(diary.runMoneyAgent).not.toHaveBeenCalled()
  })
  it.each(['missing account','invalid date','missing leg','incorrect card type'])('does not resume a malformed or no-longer-authorized plan: %s',async(reason)=>{
    const d=plan(reason==='missing account'?'foreign':'bank')
    if(reason==='invalid date')d.legs[0].occurredAt='2025-02-31'
    if(reason==='missing leg')d.legs=[]
    if(reason==='incorrect card type')d.legs[0].destinationAccountId='wallet'
    rows.set(base.id,{...base,draft:d});mount()
    expect(await screen.findByText(/can’t be verified against your current accounts/)).toBeVisible()
    expect(screen.queryByRole('button',{name:'Continue preparing repayment'})).toBeNull()
    expect(diary.addDiary).not.toHaveBeenCalled();expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
})
