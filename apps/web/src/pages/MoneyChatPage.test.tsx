import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import { ConnectionContext } from '../lib/network'
import * as api from '../lib/api'
import * as service from '../lib/moneyChat'
import { MoneyChatPage } from './MoneyChatPage'
import type { CaptureContext, TransactionDraft } from '../types'

const context: CaptureContext = { accounts:[{id:'acct',name:'Everyday bank',kind:'bank'}], categories:[{id:'cat',name:'Groceries',kind:'expense'}] }
const pending: service.DiaryRow = {id:'msg-a',text:'275 at the market',status:'pending',version:1,created_at:'2026-11-30T05:00:00Z',updated_at:'2026-11-30T05:00:00Z',draft:null,reply:null,receipt_id:null}
const confirmed = {...pending, status:'confirmed' as const, receipt_id:'receipt-a', version:2}
const mealContext: CaptureContext = {accounts:context.accounts,categories:[{id:'meal',name:'Food & Dining',kind:'expense'}]}
function expenseNote(overrides: Partial<TransactionDraft> = {}): service.DiaryRow {
  const value: TransactionDraft = {
    kind:'debit', sourceText:'165 poha for office lunch', merchant:'Poha', amountPaise:16500, category:'Food & Dining',
    account:'', occurredAt:'2025-08-17', note:'', memberSplits:[], confidence:'review',
    tags:[{name:'Work Meal',normalizedName:'work meal',source:'model_suggested',reviewStatus:'needs_review',selected:true,confidence:.5}],
    ...overrides,
  }
  return {...pending,text:value.sourceText,draft:{format:'review-v1',value},reply:'Nothing has been added to your ledger.'}
}
function show(dashboard=false,ownerId='owner-A', captureContext=context) {
  const onConfirmed = vi.fn()
  const result = render(<RouterProvider><MoneyChatPage ownerId={ownerId} dashboard={dashboard} context={captureContext} members={[]} onConfirmed={onConfirmed} onAccountChanged={vi.fn()}/></RouterProvider>)
  return {...result, onConfirmed}
}
describe('Private Money Chat', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null,'','/money')
    vi.spyOn(api,'getCaptureContext').mockResolvedValue(context)
    vi.spyOn(service,'getMoneyAgentStatus').mockResolvedValue({configured:true,private_reports:true,provider:'Gemini',model:'gemini-4-hydrogen'})
    vi.spyOn(service,'listDiary').mockResolvedValue({items:[],has_more:false})
  })
  afterEach(() => {cleanup(); vi.restoreAllMocks()})

  const cedar = {id:'credit-a',name:'Cedar',kind:'credit_card'} as const
  it('labels send time separately from a backdated expense, in India time',async()=>{
    vi.mocked(service.listDiary).mockResolvedValue({items:[expenseNote({occurredAt:'2025-08-17'})],has_more:false})
    show();const sent=await screen.findByLabelText(/Sent 30 Nov 2026, 10:30\s*am IST/i)
    expect(sent).toHaveAttribute('datetime',pending.created_at)
    expect(sent).toHaveTextContent(/10:30\s*am/i)
  })
  it('offers reconnection instead of saying the owner turned off questions when the status check fails',async()=>{
    vi.mocked(service.getMoneyAgentStatus).mockRejectedValueOnce(new Error('network')).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'sample'})
    show();await userEvent.click(await screen.findByRole('button',{name:'Retry assistant'}))
    expect(await screen.findByRole('textbox',{name:'Payment or question'})).toBeEnabled()
    expect(screen.queryByRole('button',{name:'Retry assistant'})).toBeNull()
  })
  it('explains image-specific unavailability on demand even if typed chat is enabled',async()=>{
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'sample',image_preview:false})
    show(); await screen.findByText('Your next purchase starts here.')
    const help=screen.getByRole('button',{name:'Screenshot upload availability'})
    expect(screen.queryByLabelText('Choose screenshot')).not.toBeInTheDocument()
    await userEvent.click(help);expect(screen.getByText(/Screenshot reading isn’t enabled for this account/)).toBeVisible()
    await userEvent.click(help);expect(help).toHaveAttribute('aria-expanded','false')
  })
  const bank = {id:'bank-only',name:'Cedar Savings',kind:'bank'} as const
  it.each([
    ['850 guesthouse by credit card',cedar.id], // old draft guessed the only saved card
    ['850 guesthouse via Fern credit card',bank.id],
    ['850 at Cedar paid by credit card',cedar.id], // merchant, not the card name
    ['850 guesthouse via Cedar or Fern credit card',cedar.id],
  ])('asks for a card on an ambiguous or unknown payment, including older drafts: %s', async(sourceText,sourceAccountId)=>{
    const user=userEvent.setup(),row=expenseNote({sourceText,sourceAccountId,account:'Old selection'})
    const ctx={...mealContext,accounts:[bank,cedar]}
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    vi.mocked(api.getCaptureContext).mockResolvedValue(ctx)
    const confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',ctx)
    const select=await screen.findByRole('combobox',{name:'Which credit card did you use?'})
    expect(select).toHaveValue('')
    expect(within(select).getByRole('option',{name:'Cedar'})).toBeVisible()
    expect(within(select).queryByRole('option',{name:bank.name})).toBeNull()
    expect(screen.getByRole('button',{name:'Save expense'})).toBeDisabled()
    expect(screen.getByRole('button',{name:'Add a credit card'})).toBeEnabled()
    await user.click(screen.getByRole('button',{name:'Edit details'}))
    const paid=await screen.findByRole('combobox',{name:'Paid from account'})
    expect(paid).toHaveValue('')
    expect(within(paid).queryByRole('option',{name:bank.name})).toBeNull()
    expect(screen.getByRole('button',{name:'Confirm and add transaction'})).toBeDisabled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('recognizes a unique named card but never confirms a purchase automatically',async()=>{
    const row=expenseNote({sourceText:'850 for a guesthouse via Cedar credit-card',sourceAccountId:cedar.id,account:cedar.name})
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',{...mealContext,accounts:[bank,cedar]})
    expect(await screen.findByRole('button',{name:'Save from Cedar'})).toBeEnabled()
    expect(screen.queryByRole('combobox',{name:'Which credit card did you use?'})).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('adds a missing card without losing the purchase or charging it; reuses the create key after a lost reply',async()=>{
    const user=userEvent.setup(), first=expenseNote({sourceText:'850 for a room on Fern credit card'}),
      second={...expenseNote({sourceText:'700 for a lamp by credit card'}),id:'another-draft'}
    vi.mocked(service.listDiary).mockResolvedValue({items:[first,second],has_more:false})
    const created={...cedar,id:'card-fern',name:'Fern',isArchived:false,currency:'INR',openingBalancePaise:-30025,currentBalancePaise:-30025,creditLimitPaise:null,statementDay:null,paymentDueDay:null}
    const create=vi.spyOn(api,'createManagedAccount').mockRejectedValueOnce(new Error('Could not verify the new card.')).mockResolvedValueOnce(created)
    const confirm=vi.spyOn(service,'confirmDiary').mockImplementation(async(row,draft)=>({...row,status:'confirmed',draft:api.toApiDraft(draft),receipt_id:'new-receipt',version:3}))
    function Harness() {
      const [ctx,set]=useState<CaptureContext>({...mealContext,accounts:[bank]})
      return <RouterProvider><MoneyChatPage ownerId="owner-forms" members={[]} context={ctx} onConfirmed={()=>{}} onAccountChanged={c=>set(v=>({...v,accounts:[...v.accounts,c]}))}/></RouterProvider>
    }
    render(<Harness/>)
    const row=within((await screen.findByText(first.text)).closest('article')!)
    const other=within(screen.getByText(second.text).closest('article')!)
    expect(row.getByText('No credit cards added yet.')).toBeVisible()
    expect(row.queryByRole('button',{name:/save from cedar savings/i})).toBeNull()
    await user.click(row.getByRole('button',{name:'Add a credit card'}))
    const form=row.getByRole('form',{name:'New credit card'})
    await user.type(within(form).getByLabelText('Card nickname'),created.name)
    const submit=within(form).getByRole('button',{name:'Add card'})
    await user.click(submit)
    expect(create).not.toHaveBeenCalled() // no zero silently supplied
    await user.type(within(form).getByLabelText(/amount owed before this purchase/i),'300.25')
    await user.click(submit)
    expect(await within(form).findByRole('alert')).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
    await user.click(submit)
    expect(create.mock.calls[0]).toEqual([{name:'Fern',kind:'credit_card',opening_balance_paise:-30025,credit_limit_paise:null,statement_day:null,payment_due_day:null},expect.any(String)])
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    const save=await row.findByRole('button',{name:'Save from Fern'})
    expect(row.queryByRole('form')).toBeNull()
    expect(other.getByRole('combobox',{name:'Which credit card did you use?'})).toHaveValue('')
    expect(other.getByRole('option',{name:'Fern'})).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
    await user.click(save)
    expect(await row.findByText('Expense saved')).toBeVisible()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(first,expect.objectContaining({sourceAccountId:created.id,account:'Fern'}))
  })

  it('preserves an assistant handoff as editable, unsent text and links to supporting ledger tools', async () => {
    const add=vi.spyOn(service,'addDiary'), model=vi.spyOn(service,'runMoneyAgent')
    render(<RouterProvider><MoneyChatPage ownerId="owner-A" initialQuestion="What changed this month?" context={context} members={[]} onConfirmed={vi.fn()} onAccountChanged={vi.fn()}/></RouterProvider>)
    await screen.findByText('Your next purchase starts here.')
    expect(screen.getByLabelText(/^Payment/)).toHaveValue('What changed this month?')
    expect(add).not.toHaveBeenCalled(); expect(model).not.toHaveBeenCalled()
    await userEvent.click(screen.getByLabelText('Chat options'))
    const footer=within(document.querySelector('.money-foot')!)
    for (const [name, path] of [['All transactions','/transactions'],['Shared balances','/shared'],['Add a transaction','/add'],['Accounts & settings','/settings']]) {
      expect(footer.getByRole('link',{name})).toHaveAttribute('href',path)
    }
    expect(screen.queryByRole('link',{name:/classic dashboard/i})).toBeNull()
  })
  it('persists the note first and never calls a model or confirmation without consent',async()=>{
    const user=userEvent.setup(), add=vi.spyOn(service,'addDiary').mockResolvedValue(pending)
    const model=vi.spyOn(service,'runMoneyAgent'), confirm=vi.spyOn(service,'confirmDiary')
    show()
    await screen.findByText('Your next purchase starts here.')
    await user.type(screen.getByLabelText(/^Payment/),'275 at the market{enter}')
    expect(add).toHaveBeenCalledWith(expect.any(String),pending.text)
    expect(await screen.findByRole('button',{name:'Add transaction details'})).toBeVisible()
    expect(model).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
  })
  it('reuses a message ID on network retry', async()=>{
    const user=userEvent.setup(), add=vi.spyOn(service,'addDiary').mockRejectedValueOnce(new Error()).mockResolvedValueOnce(pending)
    show();await screen.findByText('Your next purchase starts here.')
    await user.type(screen.getByLabelText(/^Payment/),'275 at the market{enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Retry the same message')
    await user.click(screen.getByRole('button',{name:'Retry send'}))
    expect(add.mock.calls[0]).toEqual(add.mock.calls[1])
    expect(await screen.findByRole('button',{name:'Add transaction details'})).toBeVisible()
  })
  it('shows delivery immediately, ignores double submit, and preserves the new note when an older history load finishes', async()=>{
    const note = {...pending,text:'32 sample juice'}
    let finishSend!: (row:service.DiaryRow)=>void, finishHistory!: (page:{items:service.DiaryRow[];has_more:boolean})=>void
    vi.mocked(service.listDiary).mockImplementation(()=>new Promise(resolve=>{finishHistory=resolve}))
    const add=vi.spyOn(service,'addDiary').mockImplementation(()=>new Promise(resolve=>{finishSend=resolve}))
    const confirm=vi.spyOn(service,'confirmDiary')
    show()
    const editor=screen.getByRole('textbox',{name:/^Payment/}), form=editor.closest('form')!
    fireEvent.change(editor,{target:{value:note.text}})
    fireEvent.submit(form);fireEvent.submit(form)
    expect(screen.getByText('Sending message…')).toBeVisible()
    expect(add).toHaveBeenCalledTimes(1);expect(editor).toHaveValue(note.text)
    await act(async()=>{finishSend(note)})
    expect(screen.queryByText('Sending message…')).toBeNull()
    expect(screen.getByText(note.text)).toBeVisible()
    // The old snapshot was requested before the send and does not contain this row.
    await act(async()=>{finishHistory({items:[],has_more:false})})
    expect(screen.getAllByText(note.text)).toHaveLength(1)
    expect(screen.getByRole('button',{name:'Add transaction details'})).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('does not reinterpret an existing reviewed draft returned after an uncertain send',async()=>{
    const user=userEvent.setup(), row=expenseNote({sourceText:'32 sample juice',amountPaise:3200,merchant:'Sample juice'})
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'fixture'})
    const send=vi.spyOn(service,'addDiary').mockRejectedValueOnce(new Error('lost acknowledgement')).mockResolvedValueOnce(row)
    const agent=vi.spyOn(service,'runMoneyAgent'),patch=vi.spyOn(service,'patchDiary'),confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',mealContext)
    await user.type(await screen.findByRole('textbox',{name:'Payment or question'}),row.text+'{enter}')
    await user.click(await screen.findByRole('button',{name:'Retry send'}))
    expect(await screen.findByRole('heading',{name:'Sample juice'})).toBeVisible()
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1])
    expect(agent).not.toHaveBeenCalled();expect(patch).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
  })
  it('uses document scrolling and keeps a shortcut to the message box with enlarged phone text',async()=>{
    const width=Object.getOwnPropertyDescriptor(window,'innerWidth')!,original=document.documentElement.style.fontSize
    Object.defineProperty(window,'innerWidth',{configurable:true,writable:true,value:360})
    document.documentElement.style.fontSize='32px'
    try {
      const page=show(); await screen.findByText('Your next purchase starts here.')
      expect(page.container.querySelector('.money-chat-frame')).toHaveClass('money-chat-page-flow')
      expect(screen.getByRole('button',{name:'Jump to message box ↓'})).toBeVisible()
      document.documentElement.style.fontSize='16px';fireEvent(window,new Event('resize'))
      expect(page.container.querySelector('.money-chat-frame')).not.toHaveClass('money-chat-page-flow')
    } finally {document.documentElement.style.fontSize=original;Object.defineProperty(window,'innerWidth',width)}
  })
  it('keeps the amount first when editing a long pasted message without losing the original',async()=>{
    const source='Sample receipt with four different line items. '.repeat(12).trim(),row=expenseNote({sourceText:source})
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    show(false,'owner-A',mealContext)
    await userEvent.click(await screen.findByRole('button',{name:'Edit details'}))
    const summary=screen.getByText('Original message',{selector:'summary'}), retained=screen.getByText(source)
    expect(summary.closest('details')).not.toHaveAttribute('open')
    expect(retained).not.toBeVisible();expect(screen.getByLabelText('Amount in rupees')).toBeVisible()
    await userEvent.click(summary);expect(retained).toBeVisible()
  })
  it('starts a dashboard handoff in the pending queue and restores the editing turn without saving',async()=>{
    window.history.replaceState({pendingOnly:true},'','/money')
    vi.mocked(service.listDiary).mockResolvedValue({items:[pending,{...confirmed,id:'second',text:'Already in ledger'}],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary'),user=userEvent.setup()
    show();const queue=await screen.findByRole('region',{name:'Unsaved drafts'})
    await within(queue).findByText(pending.text);expect(within(queue).queryByText('Already in ledger')).toBeNull()
    await user.click(within(queue).getByRole('button',{name:'Add transaction details'}))
    expect(await screen.findByRole('heading',{name:'Review transaction'})).toHaveFocus()
    await user.click(screen.getByRole('button',{name:'Back'}))
    expect(await screen.findByRole('article')).toHaveFocus()
    await user.click(screen.getByRole('button',{name:'All messages'}))
    expect(await screen.findByText('Already in ledger')).toBeVisible();expect(confirm).not.toHaveBeenCalled()
  })
  it('stops an in-flight answer and retries the same saved question without creating a second message',async()=>{
    const user=userEvent.setup(), question={...pending,text:'What did I spend?'}
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'hosted'})
    const add=vi.spyOn(service,'addDiary').mockResolvedValue(question),confirm=vi.spyOn(service,'confirmDiary')
    const run=vi.spyOn(service,'runMoneyAgent').mockImplementationOnce((_id,_text,_scope,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')))))
      .mockResolvedValueOnce({kind:'answer',title:'December spending',text:'One matching purchase.',amount_paise:14500,rows:[]})
    vi.spyOn(service,'patchDiary').mockImplementation(async(r,status,draft,reply)=>({...r,status,draft,reply,version:2}))
    show();await screen.findByText('Your next purchase starts here.')
    await user.type(screen.getByLabelText(/^Payment/),question.text+'{enter}')
    await user.click(await screen.findByRole('button',{name:'Stop'}))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your message is still here')
    await user.click(screen.getByRole('button',{name:'Retry assistant'}))
    expect(await screen.findByText('One matching purchase.')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent('Answer ready: ₹145.')
    expect(screen.getByRole('status')).toHaveAttribute('aria-atomic','true')
    expect(run.mock.calls.map(c=>c[0])).toEqual([question.id,question.id]);expect(add).toHaveBeenCalledTimes(1);expect(confirm).not.toHaveBeenCalled()
  })
  it('times out a stalled response after 45 seconds, keeps the original message and exits the progress state',async()=>{
    const question={...pending,text:'Show my spending'}
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'hosted'})
    const add=vi.spyOn(service,'addDiary').mockResolvedValue(question),confirm=vi.spyOn(service,'confirmDiary')
    vi.spyOn(service,'runMoneyAgent').mockImplementation((_id,_text,_scope,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('timeout')))))
    show();await screen.findByText('Your next purchase starts here.')
    const editor=screen.getByLabelText(/^Payment/);fireEvent.change(editor,{target:{value:question.text}})
    vi.useFakeTimers()
    try {
      await act(async()=>{fireEvent.submit(editor.closest('form')!)})
      expect(screen.getByRole('button',{name:'Stop'})).toBeVisible()
      await act(async()=>{await vi.advanceTimersByTimeAsync(45_001)})
      expect(screen.queryByRole('button',{name:'Stop'})).toBeNull()
      expect(screen.getByRole('alert')).toHaveTextContent('The assistant took too long')
      expect(screen.getByText(question.text)).toBeVisible();expect(screen.getByRole('button',{name:'Retry assistant'})).toBeEnabled()
      expect(add).toHaveBeenCalledTimes(1);expect(confirm).not.toHaveBeenCalled()
    } finally {vi.useRealTimers()}
  })
  it('survives a disconnect during delivery and during interpretation, preserving text and deduplicating both retries',async()=>{
    const question={...pending,text:'What did I spend?'}, user=userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'hosted'})
    const add=vi.spyOn(service,'addDiary').mockRejectedValueOnce(new Error('connection interrupted')).mockResolvedValueOnce(question)
    const run=vi.spyOn(service,'runMoneyAgent').mockImplementationOnce((_id,_text,_scope,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('disconnected')))))
      .mockResolvedValueOnce({kind:'answer',title:'Spending report',text:'Your recorded total.',rows:[]})
    vi.spyOn(service,'patchDiary').mockImplementation(async(r,status,draft,reply)=>({...r,status,draft,reply,version:2}))
    const confirm=vi.spyOn(service,'confirmDiary'),renderConnection=(online:boolean)=><ConnectionContext.Provider value={online?'online':'unreachable'}><RouterProvider><MoneyChatPage ownerId="sample-owner" context={context} members={[]} onConfirmed={vi.fn()} onAccountChanged={vi.fn()}/></RouterProvider></ConnectionContext.Provider>
    const ui=render(renderConnection(true));await screen.findByText('Your next purchase starts here.')
    const editor=screen.getByLabelText(/^Payment/);await user.type(editor,question.text+'{enter}')
    await screen.findByText(/retry the same message/i);ui.rerender(renderConnection(false))
    expect(editor).toHaveValue(question.text);expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled()
    ui.rerender(renderConnection(true));await user.click(screen.getByRole('button',{name:'Send message'}));await screen.findByRole('button',{name:'Stop'})
    ui.rerender(renderConnection(false));expect(await screen.findByText(/connection interrupted/i)).toBeVisible()
    expect(screen.getByRole('button',{name:'Retry assistant'})).toBeDisabled()
    ui.rerender(renderConnection(true));await user.click(screen.getByRole('button',{name:'Retry assistant'}))
    expect(await screen.findByText('Your recorded total.')).toBeVisible();expect(add.mock.calls[0]).toEqual(add.mock.calls[1])
    expect(run.mock.calls.map(c=>c[0])).toEqual([question.id,question.id]);expect(confirm).not.toHaveBeenCalled()
  })
  it('lets an opted-in assistant suggest fields, without substituting an unknown account or posting to the ledger',async()=>{
    const user=userEvent.setup(), meal={...pending,text:'275 for office lunch at market'}
    vi.spyOn(service,'addDiary').mockResolvedValue(meal)
    const model=vi.spyOn(service,'runMoneyAgent').mockResolvedValue({kind:'draft',title:'Review',text:'Which account?',draft:{
      kind:'expense',amount_paise:27500,description:'Market',occurred_on:'2026-11-30',account_id:'unknown',category:'food & dining',tags:['Work Meal','work meal']}})
    const patch=vi.spyOn(service,'patchDiary').mockImplementation(async(r,status,draft,reply)=>({...r,status,draft,reply,version:r.version+1}))
    const confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',mealContext);await screen.findByText('Your next purchase starts here.')
    await user.click(screen.getByLabelText('Chat options'))
    await user.click(screen.getByRole('checkbox',{name:/Use the assistant/}))
    await user.type(screen.getByLabelText(/^Payment/),meal.text+'{enter}')
    await waitFor(()=>expect(patch).toHaveBeenCalledTimes(1))
    expect(model).toHaveBeenCalledWith(meal.id,meal.text,{month:service.indiaDate().slice(0,7)},expect.any(AbortSignal),expect.any(Function),'Gemini')
    expect(patch.mock.calls[0][2]).toMatchObject({format:'review-v1',value:{category:'Food & Dining',account:'',amountPaise:27500,tags:[{normalizedName:'work meal'}]}})
    expect(await screen.findByRole('button',{name:/save from everyday bank/i})).toBeEnabled()
    expect(within(screen.getByRole('article')).getByText(/₹275/)).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('manual review requires choosing an account and only confirms on an explicit click; a lost response reconciles by note ID',async()=>{
    const user=userEvent.setup()
    vi.mocked(service.listDiary).mockResolvedValue({items:[pending],has_more:false})
    const model=vi.spyOn(api,'parseDraft'), confirm=vi.spyOn(service,'confirmDiary').mockRejectedValue(new Error('lost reply'))
    const check = vi.spyOn(service,'getDiary').mockResolvedValue(confirmed)
    const {onConfirmed}=show()
    await user.click(await screen.findByRole('button',{name:'Add transaction details'}))
    await screen.findByRole('heading',{name:'Review transaction'})
    await user.type(screen.getByLabelText('Amount in rupees'),'275')
    await user.type(screen.getByLabelText('Description'),'Market')
    await user.selectOptions(screen.getByLabelText('Category'),'Groceries')
    expect(screen.getByRole('button',{name:'Confirm and add transaction'})).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('Paid from account'),'0')
    expect(confirm).not.toHaveBeenCalled();expect(model).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button',{name:'Confirm and add transaction'}))
    expect(await screen.findByRole('button',{name:'View transaction'})).toBeVisible()
    expect(confirm).toHaveBeenCalledTimes(1);expect(check).toHaveBeenCalledWith('msg-a'); expect(onConfirmed).toHaveBeenCalledTimes(1)
  })
  it('opens an older saved draft in chat without asking the model again; a double tap saves a single receipt',async()=>{
    const user=userEvent.setup(), row=expenseNote(), model=vi.spyOn(service,'runMoneyAgent')
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    let finish!: (row:service.DiaryRow)=>void
    const confirm=vi.spyOn(service,'confirmDiary').mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
    const {onConfirmed}=show(false,'owner-A',mealContext)
    const save=await screen.findByRole('button',{name:/save from everyday bank/i})
    const turn=within(screen.getByRole('article'))
    for (const label of [/₹165/,/Food & Dining/,/Poha/,/17.*Aug/,/Work Meal/i]) {
      expect(turn.getByText(label)).toBeVisible()
    }
    expect(turn.getByRole('button',{name:/edit details/i})).toBeVisible()
    expect(turn.queryByText(/not in the ledger|nothing has been added/i)).toBeNull()
    expect(model).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled()
    await user.dblClick(save)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(row,expect.objectContaining({
      amountPaise:16500,category:'Food & Dining',sourceAccountId:'acct',account:'Everyday bank',occurredAt:'2025-08-17',
      tags:[expect.objectContaining({normalizedName:'work meal',selected:true})]
    }))
    expect(onConfirmed).not.toHaveBeenCalled()
    await act(async()=>{finish({...row,status:'confirmed',reply:null,draft:api.toApiDraft(confirm.mock.calls[0][1]),receipt_id:'receipt-meal',version:2})})
    expect(await turn.findByText('Expense saved')).toBeVisible()
    expect(turn.getByRole('button',{name:'View transaction'})).toBeVisible(); expect(onConfirmed).toHaveBeenCalledTimes(1)
  })
  it('asks which account paid when there is a choice; a retry keeps that choice and does not invent a receipt',async()=>{
    const user=userEvent.setup(), row=expenseNote()
    const accounts: CaptureContext['accounts']=[...mealContext.accounts,{id:'card',name:'Lunch card',kind:'credit_card'}]
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary').mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async(original,draft)=>({
      ...original,status:'confirmed',reply:null,draft:api.toApiDraft(draft),receipt_id:'receipt-card',version:original.version+1
    }))
    vi.spyOn(service,'getDiary').mockResolvedValue(row)
    show(false,'owner-A',{...mealContext,accounts})
    const chooser=await screen.findByRole('combobox',{name:/which account did you pay from/i})
    expect((chooser as HTMLSelectElement).selectedOptions[0]?.textContent).not.toMatch(/Everyday bank|Lunch card/)
    await user.selectOptions(chooser,within(chooser).getByRole('option',{name:'Lunch card'}))
    expect(confirm).not.toHaveBeenCalled()
    const save=()=>screen.getByRole('button',{name:/^save/i})
    await user.click(save())
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.queryByRole('button',{name:'View transaction'})).toBeNull()
    expect((chooser as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('Lunch card')
    await user.click(save())
    expect(await within(screen.getByRole('article')).findByText('Expense saved')).toBeVisible()
    expect(confirm).toHaveBeenCalledTimes(2)
    for (const call of confirm.mock.calls) {
      expect(call).toEqual([row,expect.objectContaining({account:'Lunch card',sourceAccountId:'card',amountPaise:16500})])
    }
  })
  it('uses the named account even when the owner has multiple accounts',async()=>{
    const row=expenseNote({sourceAccountId:'card',account:'Lunch card'}), confirm=vi.spyOn(service,'confirmDiary')
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    show(false,'owner-A',{...mealContext,accounts:[...mealContext.accounts,{id:'card',name:'Lunch card',kind:'credit_card'}]})
    expect(await screen.findByRole('button',{name:/save from lunch card/i})).toBeEnabled()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('requires fresh choices for an obsolete payment account and a missing expense category',async()=>{
    const user=userEvent.setup(), row=expenseNote({account:'Old account',sourceAccountId:'inactive',category:''})
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',{...mealContext,categories:[...mealContext.categories,{id:'salary',name:'Salary',kind:'income'}]})
    const pay=await screen.findByRole('combobox',{name:/which account did you pay from/i})
    const category=screen.getByRole('combobox',{name:/category/i})
    expect(within(pay).queryByRole('option',{name:'Old account'})).toBeNull()
    expect(within(category).queryByRole('option',{name:'Salary'})).toBeNull()
    await user.selectOptions(pay,within(pay).getByRole('option',{name:'Everyday bank'}))
    expect(screen.getByRole('button',{name:/save from everyday bank/i})).toBeDisabled()
    await user.selectOptions(category,within(category).getByRole('option',{name:'Food & Dining'}))
    expect(screen.getByRole('button',{name:/save from everyday bank/i})).toBeEnabled()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('skips an entry without saving money; showing skipped history never replays old wording',async()=>{
    const user=userEvent.setup(),row=expenseNote()
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary')
    const patch=vi.spyOn(service,'patchDiary').mockResolvedValue({...row,status:'cancelled',draft:null,reply:'Note kept. No transaction was added.'})
    show(false,'owner-A',mealContext)
    const options=await screen.findByLabelText('Entry options')
    expect(options.closest('details')).not.toHaveAttribute('open')
    await user.click(options); await user.click(screen.getByRole('button',{name:'Skip this entry'}))
    expect(patch).toHaveBeenCalledWith(row,'cancelled',null,null)
    expect(screen.queryByText(row.text)).toBeNull()
    await user.click(screen.getByLabelText('Chat options'))
    await user.click(screen.getByRole('checkbox',{name:'Show skipped messages'}))
    expect(screen.getByText(row.text)).toBeVisible()
    expect(screen.getByText('Skipped',{exact:true})).toBeVisible()
    expect(screen.queryByText(/note kept|no transaction was added/i)).toBeNull()
    expect(screen.queryByRole('button',{name:/save from|view transaction/i})).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('shows the saved amount, purchase and payment account on return; hides skipped messages',async()=>{
    const skipped={...pending,id:'skipped',text:'old unused message',status:'cancelled' as const,reply:'Note kept. No transaction was added.'}
    const saved={...confirmed,draft:{kind:'expense',description:'Bus ticket',amount_paise:4500,source_account_id:'acct'}}
    vi.mocked(service.listDiary).mockResolvedValue({items:[skipped,saved],has_more:false})
    const confirm=vi.spyOn(service,'confirmDiary')
    show()
    expect(await screen.findByText('₹45 for Bus ticket · Everyday bank')).toBeVisible()
    expect(screen.getByRole('button',{name:'View transaction'})).toBeVisible()
    expect(screen.queryByText(skipped.text)).toBeNull()
    expect(screen.queryByText(skipped.reply)).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
  })
  it.each([
    ['a split',{memberSplits:[{memberId:'guest',memberName:'Guest',amountPaise:3000}]}],
    ['a transfer',{kind:'transfer',category:'Transfer',destinationAccount:'Lunch card',destinationAccountId:'card'}],
    ['a warning',{warnings:['Check whether this is your personal share.']}],
  ] satisfies [string, Partial<TransactionDraft>][])('does not fast-save %s as an ordinary personal expense',async(_,fields)=>{
    const row=expenseNote(fields)
    const confirm=vi.spyOn(service,'confirmDiary')
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    show(false,'owner-A',mealContext)
    await screen.findByText(row.text)
    const turn=within(screen.getByRole('article'))
    expect(turn.queryByRole('button',{name:/^save from/i})).toBeNull()
    expect(turn.getByRole('button',{name:/review|edit details/i})).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('keeps category reasoning, attributes and evidence when a rich draft is reopened and kept for later',async()=>{
    const user=userEvent.setup(), ev={source:'user_explicit',reviewStatus:'needs_review',confidence:1} as const
    const categorySuggestion={source:'safe_catalog',confidence:.9,reason:'The message mentions lunch.'} as const
    const metadata={version:1 as const,evidence:{merchant:ev},attributes:[{key:'meal_occasion' as const,value:'Lunch',...ev}]}
    const row=expenseNote({metadata,categorySuggestion})
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    vi.mocked(api.getCaptureContext).mockResolvedValue(mealContext)
    const patch=vi.spyOn(service,'patchDiary').mockImplementation(async(r,status,draft,reply)=>({...r,status,draft,reply,version:r.version+1}))
    const confirm=vi.spyOn(service,'confirmDiary')
    show(false,'owner-A',mealContext)
    await user.click(await screen.findByRole('button',{name:'Review expense'}))
    expect(screen.getByText(categorySuggestion.reason)).toBeVisible()
    expect(screen.getByText('Lunch',{exact:true})).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Keep draft for later'}))
    expect(patch).toHaveBeenCalledWith(row,'pending',expect.objectContaining({value:expect.objectContaining({metadata,categorySuggestion})}),null)
    expect(confirm).not.toHaveBeenCalled()
  })
  it('lets the user review the amount even when optional saved annotations are malformed',async()=>{
    const user=userEvent.setup(), row=expenseNote(), d=row.draft as {format:string;value:TransactionDraft}
    row.draft={...d,value:{...d.value,metadata:{version:1,evidence:{},attributes:[{key:'meal_occasion',value:{invalid:true}}]},
      categorySuggestion:{source:'safe_catalog',confidence:1,reason:{invalid:true}}}}
    vi.mocked(service.listDiary).mockResolvedValue({items:[row],has_more:false})
    vi.mocked(api.getCaptureContext).mockResolvedValue(mealContext)
    show(false,'owner-A',mealContext)
    await user.click(await screen.findByRole('button',{name:'Review expense'}))
    expect(screen.getByRole('heading',{name:'Review transaction'})).toBeVisible()
    expect(screen.getByLabelText('Amount in rupees')).toHaveValue(165)
    expect(screen.queryByRole('heading',{name:/suggested category/i})).toBeNull()
    expect(screen.getByText('No extra context was inferred.')).toBeVisible()
  })
  it('requests the archive from the service without deleting or changing the ledger',async()=>{
    const user=userEvent.setup(), mutate=vi.spyOn(service,'patchDiary'),confirm=vi.spyOn(service,'confirmDiary')
    show();await screen.findByText('Your next purchase starts here.')
    await user.click(screen.getByLabelText('Chat options'))
    await user.click(screen.getByRole('button',{name:'Archive'}));await screen.findByText('No matching messages')
    await user.type(screen.getByLabelText('Search archive'),'Market{enter}')
    await waitFor(()=>expect(service.listDiary).toHaveBeenCalledWith('archive','Market'))
    expect(mutate).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
  })
  it('opens a clarification as an editable message and does not send it automatically',async()=>{
    const user=userEvent.setup(),add=vi.spyOn(service,'addDiary')
    const ask='Which account did you use?'
    vi.mocked(service.listDiary).mockResolvedValue({items:[{...pending,status:'answered',reply:ask,draft:{kind:'clarify',title:'One detail',text:ask,rows:[]}}],has_more:false})
    show();await user.click(await screen.findByRole('button',{name:'Add a detail'}))
    expect(screen.getByRole('textbox',{name:/^Payment/})).toHaveValue(pending.text+' ')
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

  it('answers from matching private receipts on a filtered dashboard without sending freeform data to a model',async()=>{
    const user = userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:false,private_reports:true,provider:'Gemini',model:'gemini-4-hydrogen'})
    vi.spyOn(service,'getMoneyOverview').mockResolvedValue({month:'2026-11',income_paise:0,spend_paise:0,income_count:0,expense_count:0,merchants:[],entries:[],source_count:0,has_more:false})
    const ask=vi.spyOn(service,'getPrivateReport').mockResolvedValue({kind:'answer',title:'Grocery spending',text:'One matching purchase.',amount_paise:27500,rows:[{id:'receipt-a',label:'Market',amount_paise:27500}]})
    const model=vi.spyOn(service,'runMoneyAgent'), add=vi.spyOn(service,'addDiary')
    show(true);await user.click(screen.getByRole('button',{name:'Filters'}))
    await user.selectOptions(screen.getByLabelText('Category',{exact:true}),'Groceries')
    await user.selectOptions(screen.getByLabelText('Account',{exact:true}),'acct')
    await user.type(screen.getByRole('textbox',{name:'Search'}),'Market{enter}')
    await user.click(screen.getByText(/Reports for this view/))
    await user.click(screen.getByRole('button',{name:'What did I spend?'}))
    expect(ask).toHaveBeenCalledWith('spending',{month:service.indiaDate().slice(0,7),category:'Groceries',account_id:'acct',search:'Market'})
    expect(await screen.findByRole('heading',{name:'Grocery spending'})).toBeVisible()
    await user.click(screen.getByText('Supporting entries (1)'))
    await user.click(screen.getByRole('button',{name:/Market.*₹275/}))
    expect(window.location.pathname).toBe('/transactions')
    expect(model).not.toHaveBeenCalled(); expect(add).not.toHaveBeenCalled()
  })

  it('ignores late answers after a view change and recovers from report errors',async()=>{
    const user=userEvent.setup()
    vi.spyOn(service,'getMoneyOverview').mockResolvedValue({month:'2026-11',income_paise:0,spend_paise:0,income_count:0,expense_count:0,merchants:[],entries:[],source_count:0,has_more:false})
    let complete!: (value:service.AnswerCard)=>void
    const report=vi.spyOn(service,'getPrivateReport').mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve})).mockRejectedValueOnce(new Error())
    show(true); await user.click(screen.getByText(/Reports for this view/)); await user.click(screen.getByRole('button',{name:'Compare months'}))
    await user.click(screen.getByRole('button',{name:'Filters'})); await user.selectOptions(screen.getByLabelText('Category',{exact:true}),'Groceries')
    complete({kind:'answer',title:'Stale unfiltered answer',text:'Wrong scope',rows:[]})
    await user.click(screen.getByRole('button',{name:'What came in?'})); expect(await screen.findByRole('alert')).toHaveTextContent('load this report')
    expect(screen.queryByText('Stale unfiltered answer')).toBeNull()
    report.mockResolvedValue({kind:'answer',title:'No matching income',text:'None recorded.',rows:[]})
    await user.click(screen.getByRole('button',{name:'What came in?'})); expect(await screen.findByText('None recorded.')).toBeVisible()
  })

  it.each([false, true])('shows only the owner’s reports and explains disabled custom questions (dashboard=%s)',async(dashboard)=>{
    const user=userEvent.setup()
    // Older deployments may still advertise a sample capability. A signed-in workspace never offers it.
    const status={configured:false,private_reports:true,examples_available:true,provider:'Gemini',model:'test'}
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue(status)
    vi.spyOn(service,'getMoneyOverview').mockResolvedValue({month:'2026-11',income_paise:0,spend_paise:0,income_count:0,expense_count:0,merchants:[],entries:[],source_count:0,has_more:false})
    const model=vi.spyOn(service,'runMoneyAgent'), report=vi.spyOn(service,'getPrivateReport'),add=vi.spyOn(service,'addDiary')
    show(dashboard); await user.click(screen.getByText(dashboard ? 'Reports for this view' : 'Reports from your ledger'))
    expect(await screen.findByText(/Custom questions aren’t enabled/)).toBeVisible()
    expect(screen.getByRole('region',{name:'Private reports'})).toBeVisible()
    expect(screen.queryByText(/fictional|try Gemini|sample transfer/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    if(dashboard) expect(screen.queryByRole('button',{name:'Send question'})).not.toBeInTheDocument()
    else {await user.type(screen.getByRole('textbox',{name:'Payment details'}),'my next purchase'); expect(screen.getByRole('button',{name:'Send message'})).toBeEnabled()}
    expect(model).not.toHaveBeenCalled();expect(report).not.toHaveBeenCalled();expect(add).not.toHaveBeenCalled()
  })

  it('explains a failed capability check without promising free-form access or blocking private reports',async()=>{
    const user=userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockRejectedValue(new Error('temporary network error'))
    const report=vi.spyOn(service,'getPrivateReport').mockResolvedValue({kind:'answer',title:'My spending',text:'No confirmed purchases yet.',rows:[]})
    show();await user.click(screen.getByText('Reports from your ledger'))
    expect(await screen.findByText(/couldn’t check whether custom questions/)).toBeVisible()
    await user.click(screen.getByRole('button',{name:'What did I spend?'}));expect(await screen.findByText('No confirmed purchases yet.')).toBeVisible()
    expect(report).toHaveBeenCalledTimes(1);expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('names the actual private provider and keeps free-form opt-in off until enabled',async()=>{
    const user=userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,provider:'Ollama on this server',model:'test'})
    const model=vi.spyOn(service,'runMoneyAgent')
    show();await screen.findByText('Your next purchase starts here.')
    await user.click(screen.getByLabelText('Chat options'))
    const checkbox=screen.getByRole('checkbox',{name:/Use the assistant/})
    expect(checkbox).not.toBeChecked()
    expect(screen.getByRole('textbox',{name:'Payment details'})).toBeEnabled()
    await user.click(checkbox)
    expect(screen.getByRole('textbox',{name:'Payment or question'})).toBeEnabled()
    expect(model).not.toHaveBeenCalled()
  })

  it('remembers opt-in only for the same owner and provider; revocation also survives the next visit',async()=>{
    const user=userEvent.setup(), model=vi.spyOn(service,'runMoneyAgent')
    let page=show()
    async function preference(){await user.click(await screen.findByLabelText('Chat options'));return screen.getByRole('checkbox')}
    await user.click(await preference())
    expect(localStorage.length).toBe(1); expect(localStorage.getItem(localStorage.key(0)!)).toBe('true')
    page.unmount();page=show(false,'owner-B');expect(await preference()).not.toBeChecked()
    page.unmount();vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,provider:'Ollama',model:'local'})
    page=show();expect(await preference()).not.toBeChecked()
    page.unmount();vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,provider:'Gemini',model:'hosted'})
    page=show();const same=await preference();expect(same).toBeChecked()
    await user.click(same);expect(same).not.toBeChecked()
    page.unmount();show();expect(await preference()).not.toBeChecked()
    expect(model).not.toHaveBeenCalled()
  })

  it('starts the approved pilot in chat mode, but remembers an explicit Off on reload',async()=>{
    const user=userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,image_preview:true,default_on:true,provider:'Cloudflare Workers AI',model:'hosted'})
    let page=show()
    expect(await screen.findByRole('button',{name:'Attach screenshot'})).toBeVisible()
    expect(screen.getByLabelText('Payment or question')).toBeEnabled()
    expect(screen.getByText('Chat preferences')).not.toBeVisible()
    await user.click(screen.getByLabelText('Chat options'));await user.click(screen.getByRole('checkbox'))
    page.unmount();page=show()
    await screen.findByLabelText('Chat options')
    expect(screen.queryByRole('button',{name:'Attach screenshot'})).toBeNull()
    expect(screen.getByLabelText('Payment details')).toBeEnabled()
  })

  it('does not send an in-flight saved note if another tab revoked access before the diary write returned',async()=>{
    const user=userEvent.setup()
    let finish!: (row:service.DiaryRow)=>void
    const save=vi.spyOn(service,'addDiary').mockImplementation(()=>new Promise(resolve=>{finish=resolve})), model=vi.spyOn(service,'runMoneyAgent')
    show();await user.click(await screen.findByLabelText('Chat options'))
    await user.click(screen.getByRole('checkbox'))
    await user.type(screen.getByRole('textbox',{name:'Payment or question'}),'my note{enter}')
    await waitFor(()=>expect(save).toHaveBeenCalledTimes(1))
    act(()=>{localStorage.removeItem(localStorage.key(0)!); window.dispatchEvent(new Event('storage'))})
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    await act(async()=>{finish(pending)})
    expect(await screen.findByRole('button',{name:'Add transaction details'})).toBeVisible(); expect(model).not.toHaveBeenCalled()
  })

  it('defaults to off if the browser will not save or read a permission',async()=>{
    const user=userEvent.setup(), model=vi.spyOn(service,'runMoneyAgent')
    show();await user.click(await screen.findByLabelText('Chat options'))
    vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw Error('storage unavailable')})
    const box=screen.getByRole('checkbox');await user.click(box)
    expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t save your assistant preference')
    expect(box).not.toBeChecked();expect(model).not.toHaveBeenCalled()
  })

  it.each(['Google Gemini','Cloudflare Workers AI'])('exposes image reading only for the opted-in %s owner in recent chat; leaving discards the panel',async(provider)=>{
    const user=userEvent.setup()
    vi.mocked(service.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,image_preview:true,provider,model:'hosted'})
    show();await user.click(await screen.findByLabelText('Chat options'))
    expect(screen.queryByRole('button',{name:'Attach screenshot'})).toBeNull();await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button',{name:'Attach screenshot'}));expect(screen.getByLabelText('Choose screenshot')).toBeInTheDocument()
    await user.click(screen.getByLabelText('Chat options'))
    await user.click(screen.getByRole('button',{name:'Archive'}));expect(screen.queryByRole('button',{name:'Attach screenshot'})).toBeNull()
    await user.click(screen.getByRole('button',{name:'Back to recent messages'}));expect(screen.getByRole('button',{name:'Attach screenshot'})).toBeVisible()
    await user.click(screen.getByLabelText('Chat options'));await user.click(screen.getByRole('checkbox'))
    expect(screen.queryByRole('button',{name:'Attach screenshot'})).toBeNull()
  })
})
