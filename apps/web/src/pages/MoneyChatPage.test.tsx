import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import * as api from '../lib/api'
import * as service from '../lib/moneyChat'
import { MoneyChatPage } from './MoneyChatPage'
import type { CaptureContext } from '../types'

const context: CaptureContext = { accounts:[{id:'acct',name:'Everyday bank',kind:'bank'}], categories:[{id:'cat',name:'Groceries',kind:'expense'}] }
const pending: service.DiaryRow = {id:'msg-a',text:'275 at the market',status:'pending',version:1,created_at:'2026-11-30T05:00:00Z',updated_at:'2026-11-30T05:00:00Z',draft:null,reply:null,receipt_id:null}
const confirmed = {...pending, status:'confirmed' as const, receipt_id:'receipt-a', version:2}
function show(dashboard=false) {
  const onConfirmed = vi.fn()
  const result = render(<RouterProvider><MoneyChatPage dashboard={dashboard} context={context} members={[]} onConfirmed={onConfirmed}/></RouterProvider>)
  return {...result, onConfirmed}
}
describe('Private Money Chat', () => {
  beforeEach(() => {
    window.history.replaceState(null,'','/money')
    vi.spyOn(api,'getCaptureContext').mockResolvedValue(context)
    vi.spyOn(service,'getMoneyAgentStatus').mockResolvedValue({configured:true,provider:'Cloudflare Workers AI',model:'Gemma'})
    vi.spyOn(service,'listDiary').mockResolvedValue({items:[],has_more:false})
  })
  afterEach(() => {cleanup(); vi.restoreAllMocks()})

  it('persists the note first and never calls a model or confirmation without consent',async()=>{
    const user=userEvent.setup(), add=vi.spyOn(service,'addDiary').mockResolvedValue(pending)
    const model=vi.spyOn(service,'runMoneyAgent'), confirm=vi.spyOn(service,'confirmDiary')
    show()
    await screen.findByText('Your next purchase starts here.')
    await user.type(screen.getByLabelText('Money note or question'),'275 at the market{enter}')
    expect(add).toHaveBeenCalledWith(expect.any(String),pending.text)
    expect(await screen.findByText('Not in the ledger')).toBeVisible()
    expect(model).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
  })
  it('reuses a message ID on network retry', async()=>{
    const user=userEvent.setup(), add=vi.spyOn(service,'addDiary').mockRejectedValueOnce(new Error()).mockResolvedValueOnce(pending)
    show();await screen.findByText('Your next purchase starts here.')
    await user.type(screen.getByLabelText('Money note or question'),'275 at the market{enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Retry the same message')
    await user.click(screen.getByRole('button',{name:'Send note'}))
    expect(add.mock.calls[0]).toEqual(add.mock.calls[1])
    expect(await screen.findByText('Not in the ledger')).toBeVisible()
  })
  it('lets an opted-in assistant suggest fields, without substituting an unknown account or posting to the ledger',async()=>{
    const user=userEvent.setup();vi.spyOn(service,'addDiary').mockResolvedValue(pending)
    const model=vi.spyOn(service,'runMoneyAgent').mockResolvedValue({kind:'draft',title:'Review',text:'Which account?',draft:{
      kind:'expense',amount_paise:27500,description:'Market',occurred_on:'2026-11-30',account_id:'unknown',category:'groceries',tags:['FOOD','food']}})
    const patch=vi.spyOn(service,'patchDiary').mockImplementation(async(r,status,draft,reply)=>({...r,status,draft,reply,version:r.version+1}))
    const confirm=vi.spyOn(service,'confirmDiary')
    show();await screen.findByText('Your next purchase starts here.')
    await user.click(screen.getByText('Assistant settings'))
    await user.click(screen.getByRole('checkbox',{name:/Cloudflare-hosted/}))
    await user.type(screen.getByLabelText('Money note or question'),pending.text+'{enter}')
    await waitFor(()=>expect(patch).toHaveBeenCalledTimes(1))
    expect(model).toHaveBeenCalledWith(pending.id,pending.text,{month:service.indiaDate().slice(0,7)},expect.any(AbortSignal),expect.any(Function))
    expect(patch.mock.calls[0][2]).toMatchObject({format:'review-v1',value:{category:'Groceries',account:'',amountPaise:27500,tags:[{name:'food'}]}})
    expect(confirm).not.toHaveBeenCalled()
  })
  it('manual review requires choosing an account and only confirms on an explicit click; a lost response reconciles by note ID',async()=>{
    const user=userEvent.setup()
    vi.mocked(service.listDiary).mockResolvedValue({items:[pending],has_more:false})
    const model=vi.spyOn(api,'parseDraft'), confirm=vi.spyOn(service,'confirmDiary').mockRejectedValue(new Error('lost reply'))
    const check = vi.spyOn(service,'getDiary').mockResolvedValue(confirmed)
    const {onConfirmed}=show()
    await user.click(await screen.findByRole('button',{name:'Review entry'}))
    await screen.findByRole('heading',{name:'Review this note'})
    await user.type(screen.getByLabelText('Amount in rupees'),'275')
    await user.type(screen.getByLabelText('Description'),'Market')
    await user.selectOptions(screen.getByLabelText('Category'),'Groceries')
    expect(screen.getByRole('button',{name:'Confirm and add transaction'})).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('Paid from account'),'0')
    expect(confirm).not.toHaveBeenCalled();expect(model).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button',{name:'Confirm and add transaction'}))
    expect(await screen.findByRole('button',{name:/Open receipt/})).toBeVisible()
    expect(confirm).toHaveBeenCalledTimes(1);expect(check).toHaveBeenCalledWith('msg-a'); expect(onConfirmed).toHaveBeenCalledTimes(1)
  })
  it('requests the archive from the service without deleting or changing the ledger',async()=>{
    const user=userEvent.setup(), mutate=vi.spyOn(service,'patchDiary'),confirm=vi.spyOn(service,'confirmDiary')
    show();await screen.findByText('Your next purchase starts here.')
    await user.click(screen.getByRole('button',{name:'Archive'}));await screen.findByText('No matching archived notes')
    await user.type(screen.getByLabelText('Search archive'),'Market{enter}')
    await waitFor(()=>expect(service.listDiary).toHaveBeenCalledWith('archive','Market'))
    expect(mutate).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
  })
  it('opens a clarification as an editable message and does not send it automatically',async()=>{
    const user=userEvent.setup(),add=vi.spyOn(service,'addDiary')
    const ask='Which account did you use?'
    vi.mocked(service.listDiary).mockResolvedValue({items:[{...pending,status:'answered',reply:ask,draft:{kind:'clarify',title:'One detail',text:ask,rows:[]}}],has_more:false})
    show();await user.click(await screen.findByRole('button',{name:'Add a detail'}))
    expect(screen.getByRole('textbox',{name:'Money note or question'})).toHaveValue(pending.text+' ')
    expect(add).not.toHaveBeenCalled()
  })
  it('shows a missing income value and drills down through the same scoped API without invoking the model',async()=>{
    const user=userEvent.setup(), model=vi.spyOn(service,'runMoneyAgent')
    const overview=vi.spyOn(service,'getMoneyOverview').mockResolvedValue({month:'2026-11',income_paise:0,spend_paise:27500,income_count:0,expense_count:1,
      merchants:[],entries:[{id:'receipt-a',label:'Market',kind:'expense',category:'Groceries',occurred_on:'2026-11-20',amount_paise:27500}],source_count:1,has_more:false})
    show(true)
    const income=await screen.findByRole('button',{name:/Recorded income/})
    expect(within(income).getByText('Not recorded')).toBeVisible()
    await user.click(screen.getByRole('button',{name:/Recorded spending/}))
    await waitFor(()=>expect(overview).toHaveBeenLastCalledWith({month:service.indiaDate().slice(0,7),kind:'expense'},0))
    expect(model).not.toHaveBeenCalled()
  })
})
