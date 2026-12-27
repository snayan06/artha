import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as diary from '../lib/moneyChat'
import * as usage from '../lib/productUsage'
import * as images from '../lib/screenshotPreview'
import { RouterProvider } from '../lib/router'
import { MoneyChatPage } from './MoneyChatPage'
import type { CaptureContext } from '../types'

const ctx:CaptureContext = {accounts:[{id:'bank',name:'Birch',kind:'bank'},{id:'card',name:'Cedar',kind:'credit_card'}],categories:[{id:'cat',name:'Shopping',kind:'expense'}]}
const lines=['142 snack Cedar cc','Baker shop 117 + 189 Cedar cc','arcade 1740 Cedar cc','76 rs ice cream Birch','54 rs tea Maple bank']
const original='  6th dec\n'+lines.join('\n')+'  '
const plan:{kind:'batch_draft';items:{text:string;draft:diary.AgentDraft['draft']}[]}={kind:'batch_draft',items:lines.map((text,i)=>({text,draft:{kind:'expense',description:['Snack','Baker shop','Arcade','Ice cream','Tea'][i],category:'Shopping',occurred_on:'2026-12-06',
  amount_paise:[14200,30600,174000,7600,5400][i],account_id:['card','card','card','bank',null][i]}}))}
const owner='batch-fixture-owner'
const mount=(dashboard=false, context=ctx)=>render(<RouterProvider><MoneyChatPage ownerId={owner} dashboard={dashboard} members={[]} context={context} onConfirmed={()=>{}} onAccountChanged={()=>{}}/></RouterProvider>)
function submit(text=original) {
  const input=screen.getByRole('textbox',{name:/^Payment|Ask about this view/})
  fireEvent.change(input,{target:{value:text}}); fireEvent.submit(input.closest('form')!)
}

describe('model-decided purchase lists',()=>{
  const rows = new Map<string,diary.DiaryRow>()
  function add(id:string,text:string):diary.DiaryRow {
    const found=rows.get(id)
    if (found) { if(found.text!==text) throw new Error('conflicting text'); return found }
    const at=new Date(Date.UTC(2026,11,7,12,0,rows.size)).toISOString()
    const note:diary.DiaryRow={id,text,status:'pending',version:1,created_at:at,updated_at:at,reply:null,draft:null,receipt_id:null}
    rows.set(id,note);return note
  }
  beforeAll(()=>{if(!crypto.subtle) Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true})})
  beforeEach(()=>{
    rows.clear(); localStorage.clear(); window.history.replaceState(null,'','/money')
    vi.spyOn(diary,'getMoneyAgentStatus').mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'fixture'})
    vi.spyOn(diary,'listDiary').mockImplementation(async()=>({items:[...rows.values()].reverse(),has_more:false}))
    vi.spyOn(diary,'addDiary').mockImplementation(async(id,text)=>add(id,text))
    vi.spyOn(diary,'getDiary').mockImplementation(async(id)=>{const row=rows.get(id);if(!row) throw new Error('missing');return row})
    vi.spyOn(diary,'patchDiary').mockImplementation(async(row,status,draft,reply)=>{
      if (rows.get(row.id)?.version!==row.version) throw new Error('version changed')
      const next={...row,status,draft,reply,version:row.version+1};rows.set(row.id,next);return next
    })
    vi.spyOn(diary,'runMoneyAgent').mockResolvedValue(plan)
    vi.spyOn(diary,'confirmDiary').mockImplementation(async(row,draft)=>{
      const next:diary.DiaryRow={...row,status:'confirmed',version:row.version+1,draft:{kind:draft.kind==='credit'?'income':'expense',amount_paise:draft.amountPaise,description:draft.merchant,source_account_id:draft.sourceAccountId},receipt_id:'fixture-receipt'}
      rows.set(row.id,next);return next
    })
  })
  afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})

  it.each([true,false])('lets the owner skip or separately save a possible match (skip=%s)',async(skip)=>{
    const summary='1 possible match in the list.'
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'batch_draft',reconciliation:summary,items:[{...plan.items[0],draft:{...plan.items[0].draft,occurred_time:'19:48'},comparison:'possible' as const}]})
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit()
    expect(await screen.findByText('Same payment or a separate one?')).toBeVisible()
    expect(screen.getByText(/19:48 IST/)).toBeVisible()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button',{name:skip?'Same payment — skip this entry':'Save from Cedar'}))
    await vi.waitFor(()=>expect([...rows.values()].some(r=>r.status===(skip?'cancelled':'confirmed'))).toBe(true))
    expect(diary.confirmDiary).toHaveBeenCalledTimes(skip?0:1)
    if (!skip) expect(vi.mocked(diary.confirmDiary).mock.calls[0][1].occurredTimeIST).toBe('19:48')
  })

  it('keeps a long paste intact on clarification, and never sends a truncated message',async()=>{
    const text='Remembered purchases\n'+'Tea on my card\n'.repeat(89)+'Total differs'
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'clarify',text:'Check the listed amounts.',title:'Check totals',rows:[]})
    mount()
    const box=await screen.findByRole('textbox',{name:'Payment or question'})
    submit(text)
    await userEvent.click(await screen.findByRole('button',{name:'Add a detail'}))
    expect(box).toHaveValue(text+'\n')
    const excessive=text+'x'.repeat(800)
    submit(excessive)
    expect(box).toHaveValue(excessive)
    expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled()
    expect(screen.getByText(/Your full text is still here/)).toBeVisible()
    expect([...rows.values()].map(r=>r.text)).toEqual([text])
    expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1)
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('accepts a larger dated comparison but never treats an oversized short batch as verified',async()=>{
    const items=Array.from({length:29},(_,i)=>({
      text:`Payment ${i+1}`,comparison:'missing' as const,
      draft:{...plan.items[0].draft,description:`Payment ${i+1}`,occurred_on:`2026-05-0${4+i%4}`}
    }))
    const report:diary.AgentBatch={kind:'batch_draft',reconciliation:'29 purchases over four dates.',items}
    expect(diary.isAgentBatch(report)).toBe(true)
    expect(diary.isAgentBatch({...report,items:[...items,...items]})).toBe(false)
    expect(diary.isAgentBatch({...report,reconciliation:undefined})).toBe(false)
    vi.mocked(diary.runMoneyAgent).mockResolvedValue(report)
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit(items.map(i=>i.text).join('\n'))
    await screen.findByText(/29 purchases over four dates/,{selector:'.money-reply p'},{timeout:5000})
    expect([...rows.values()].slice(1)).toHaveLength(29)
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('keeps only the unmatched draft and its comparison after refreshing a reconciled list',async()=>{
    const summary='06 Dec 2026: 2 purchases · ₹284. 1 already recorded; 1 missing; 0 possible matches; 0 need a payment account.'
    const report:diary.AgentBatch={kind:'batch_draft',reconciliation:summary,items:[{...plan.items[0],comparison:'missing' as const}]}
    expect(diary.isAgentBatch(report)).toBe(true)
    expect(diary.isAgentBatch({...report,items:[{...plan.items[0],comparison:'invented'}]})).toBe(false)
    vi.mocked(diary.runMoneyAgent).mockResolvedValue(report)
    const first=mount();await screen.findByRole('textbox',{name:'Payment or question'})
    submit('6 Dec\nBreakfast ₹142 (Cedar)\nSnack ₹142 (Cedar)\nTotal ₹284')
    await screen.findByText(/1 already recorded; 1 missing/,{selector:'.money-reply p'})
    expect(rows.size).toBe(2);expect(diary.confirmDiary).not.toHaveBeenCalled()
    first.unmount();mount();expect(await screen.findByRole('button',{name:'Save from Cedar'})).toBeEnabled()
    expect(screen.getByText(/1 already recorded; 1 missing/,{selector:'.money-reply p'})).toBeVisible()
  })

  it('applies a typed account reply to the same pending purchase without saving or starting a new turn',async()=>{
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'draft',title:'Review',text:'Review',draft:{...plan.items[0].draft,account_id:null}})
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit('142 snack cc')
    await screen.findByRole('button',{name:'Save expense'});submit('Cedar')
    expect(await screen.findByRole('button',{name:'Save from Cedar'})).toBeEnabled()
    expect(rows.size).toBe(1);expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1);expect(diary.confirmDiary).not.toHaveBeenCalled()
    expect([...rows.values()][0].draft).toMatchObject({paymentAccountReviewed:true,value:{sourceAccountId:'card',amountPaise:14200}})
  })

  it('reviews a reconciled refund as incoming, remembers its receiving-account reply on reload, and never posts sibling expenses',async()=>{
    const input='6 Dec\nFixture snack 142 Cedar\nFixture rail ₹370 refund received'
    const refund={text:'Fixture rail ₹370 refund received',comparison:'account' as const,draft:{kind:'income' as const,description:'Refund from Fixture rail',amount_paise:37000,occurred_on:'2026-12-06',category:'Other Income',account_id:null}}
    const report:diary.AgentBatch={kind:'batch_draft',reconciliation:'1 expense; 1 refund.',items:[{...plan.items[0],comparison:'missing' as const},refund]}
    const context:CaptureContext={...ctx,categories:[...ctx.categories,{id:'in',name:'Other Income',kind:'income'}]}
    expect(diary.isAgentBatch(report)).toBe(true)
    expect(diary.isAgentBatch({...report,reconciliation:undefined})).toBe(false)
    for(const unsafe of [{...refund.draft,description:'Salary'},{...refund.draft,to_account_id:'other'},{...refund.draft,kind:'transfer'}]){
      expect(diary.isAgentBatch({...report,items:[{...refund,draft:unsafe}]})).toBe(false)
    }
    vi.mocked(diary.runMoneyAgent).mockResolvedValue(report)
    const first=mount(false,context);await screen.findByRole('textbox',{name:'Payment or question'});submit(input)
    await screen.findByText(/1 expense; 1 refund/,{selector:'.money-reply p'})
    expect(await screen.findByRole('group',{name:'Which account received the refund?'})).toBeVisible()
    expect(screen.getByRole('button',{name:'Save refund'})).toBeDisabled()
    submit('Birch')
    expect(await screen.findByRole('button',{name:'Save refund to Birch'})).toBeEnabled()
    first.unmount();mount(false,context)
    expect(await screen.findByRole('button',{name:'Save refund to Birch'})).toBeEnabled()
    expect(rows.size).toBe(3);expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1);expect(diary.confirmDiary).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button',{name:'Save refund to Birch'}))
    await screen.findByText('Refund saved',{selector:'.money-state'})
    expect(screen.getByText('₹370 received in Birch')).toBeVisible()
    expect(diary.confirmDiary).toHaveBeenCalledExactlyOnceWith(expect.anything(),expect.objectContaining({kind:'credit',merchant:'Refund from Fixture rail',sourceAccountId:'bank',amountPaise:37000,category:'Other Income'}))
    expect([...rows.values()].filter(r=>r.status==='confirmed')).toHaveLength(1)
    expect(screen.getByRole('button',{name:'Save from Cedar'})).toBeEnabled()
  })

  it('asks which payment when a bare bank reply could refer back past a newer card purchase',async()=>{
    vi.mocked(diary.runMoneyAgent).mockResolvedValueOnce({kind:'draft',title:'Review',text:'Review',draft:{...plan.items[0].draft,account_id:null}})
      .mockResolvedValueOnce({kind:'draft',title:'Review',text:'Review',draft:{...plan.items[1].draft,account_id:null}})
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit('142 snack')
    await screen.findByRole('group',{name:'Which account did you pay from?'});submit('306 pastries cc')
    await screen.findByRole('group',{name:'Which credit card did you use?'})
    const patches=vi.mocked(diary.patchDiary).mock.calls.length;submit('Birch')
    await screen.findByText('Which payment did you mean?')
    expect(diary.patchDiary).toHaveBeenCalledTimes(patches)
    await userEvent.click(screen.getByRole('button',{name:'142 snack · Birch'}))
    expect(await screen.findByRole('button',{name:'Save from Birch'})).toBeEnabled()
    expect(screen.getByRole('group',{name:'Which credit card did you use?'})).toBeVisible()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('persists an unverified line separately after reload without turning it into spending',async()=>{
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'batch_draft',items:[plan.items[0],{text:'Maybe tea',needs_review:true,shared_day:'2026-12-06'}]})
    const first=mount();await screen.findByRole('textbox',{name:'Payment or question'});submit('6th Dec\n142 snack Cedar cc\nMaybe tea')
    await screen.findByText(/1 ready to review/,{selector:'.money-reply p'})
    first.unmount();mount();await screen.findByRole('button',{name:'Review this line'})
    expect(screen.getByRole('button',{name:'Save from Cedar'})).toBeEnabled()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button',{name:'Skip this line'}))
    expect(screen.queryByRole('button',{name:'Review this line'})).toBeNull()
    expect(screen.getByRole('button',{name:'Save from Cedar'})).toBeEnabled()
  })

  it('allows an intentional second purchase only after the duplicate warning',async()=>{
    vi.mocked(diary.confirmDiary).mockRejectedValueOnce(new diary.PossibleDuplicate({id:'old',label:'Earlier snack'}))
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit()
    const snack=within((await screen.findByRole('heading',{name:'Snack'})).closest('article')!)
    await userEvent.click(snack.getByRole('button',{name:'Save from Cedar'}))
    expect(await screen.findByRole('heading',{name:'Already recorded?'})).toBeVisible()
    expect([...rows.values()].some(r=>r.status==='confirmed')).toBe(false)
    await userEvent.click(screen.getByRole('button',{name:/Separate payment/}))
    await screen.findByText('Expense saved',{selector:'.money-state'})
    expect(diary.confirmDiary).toHaveBeenLastCalledWith(expect.anything(),expect.objectContaining({amountPaise:14200}),true)
    expect([...rows.values()].filter(r=>r.status==='confirmed')).toHaveLength(1)
  })

  it('prepares persisted receipt transfers without calling the expense parser; a split never debits one bank for the total',async()=>{
    vi.stubGlobal('URL',class extends URL{static createObjectURL(){return 'blob:fixture'} static revokeObjectURL(){}})
    vi.mocked(diary.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,default_on:true,image_preview:true,provider:'Cloudflare Workers AI',model:'fixture'})
    vi.spyOn(images,'prepareScreenshot').mockResolvedValue(new Blob(['fixture'],{type:'image/jpeg'}))
    vi.spyOn(images,'readScreenshot').mockResolvedValue({kind:'card_repayment',suggestion:'Card payment',captionContext:'Birch paid',occurredOn:'2025-05-09',
      repayment:{amountPaise:99550,cardIssuer:'Cedar',funding:'multiple',fundingSources:['wallet','UPI'],walletPaise:301}})
    const context:CaptureContext={...ctx,accounts:[...ctx.accounts,{id:'wallet',name:'Pocket',kind:'wallet'}]}
    const page=mount(false,context)
    fireEvent.change(await screen.findByRole('textbox',{name:'Payment or question'}),{target:{value:'Birch paid'}})
    await userEvent.upload(screen.getByLabelText('Choose screenshot'),new File(['image'],'receipt.png',{type:'image/png'}))
    await userEvent.click(await screen.findByRole('button',{name:'Send screenshot'}))
    await userEvent.selectOptions(await screen.findByRole('combobox',{name:'Wallet you paid from'}),'wallet')
    await userEvent.click(screen.getByRole('button',{name:'Prepare two transfer drafts'}))
    await screen.findByText('Two transfer drafts ready to review. Nothing saved yet.')
    expect([...rows.values()].filter(r=>r.status==='pending').map(r=>r.draft)).toEqual([['bank',99249],['wallet',301]].map(([sourceAccountId,amountPaise])=>expect.objectContaining({
      value:expect.objectContaining({kind:'transfer',sourceAccountId,destinationAccountId:'card',amountPaise,occurredAt:'2025-05-09'})})))
    page.unmount();mount(false,context)
    expect(await screen.findAllByRole('button',{name:'Review transfer'})).toHaveLength(2)
    expect(diary.runMoneyAgent).not.toHaveBeenCalled();expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('sends the whole untouched note once; five date-grounded drafts are independent and only the clicked one is saved',async()=>{
    const counted=vi.spyOn(usage,'trackUsage')
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit()
    expect(await screen.findByText(/5 separate drafts prepared/i,{selector:'.money-reply p'})).toBeVisible()
    const parent=Array.from(rows.values())[0]
    expect(parent.text).toBe(original);expect(parent.status).toBe('answered')
    expect(diary.runMoneyAgent).toHaveBeenCalledExactlyOnceWith(parent.id,original,expect.anything(),expect.any(AbortSignal),expect.any(Function),'Cloudflare Workers AI',undefined,expect.any(Function))
    const children=[...rows.values()].slice(1)
    expect(children.map(c=>c.text)).toEqual(lines)
    expect(children.every(c=>c.status==='pending')).toBe(true)
    expect(screen.getAllByText('Unsaved draft')).toHaveLength(5)
    expect(document.querySelectorAll('time[datetime="2026-12-06"]')).toHaveLength(5)
    const bakery=within(screen.getByRole('heading',{name:'Baker shop'}).closest('article')!)
    expect(bakery.getByText('₹306')).toBeVisible()
    expect(screen.getByRole('heading',{name:'Tea'}).closest('article')).toHaveTextContent('Which account did you pay from?')
    expect(diary.confirmDiary).not.toHaveBeenCalled()
    await userEvent.click(bakery.getByRole('button',{name:'Save from Cedar'}))
    expect(await bakery.findByText('Expense saved')).toBeVisible()
    expect(diary.confirmDiary).toHaveBeenCalledExactlyOnceWith(children[1],expect.objectContaining({amountPaise:30600,occurredAt:'2026-12-06',sourceAccountId:'card'}))
    expect(screen.getAllByText('Unsaved draft')).toHaveLength(4)
    expect(counted.mock.calls).toEqual([['chat_sent'],['batch_ready'],['entry_saved']])
  })

  it('resumes a persisted plan after loss of a child acknowledgement and reload; neither reparses nor overwrites a confirmed row',async()=>{
    let interrupted=false
    vi.mocked(diary.addDiary).mockImplementation(async(id,text)=>{
      const note=add(id,text)
      if(text===lines[1] && !interrupted) {interrupted=true;throw new Error('ack lost')}
      return note
    })
    const first=mount();await screen.findByRole('textbox',{name:'Payment or question'});submit()
    await screen.findByRole('button',{name:'Continue preparing drafts'})
    const [parent,child,unfinished]=[...rows.values()]
    expect(parent.draft).toMatchObject(plan);expect(unfinished.draft).toBeNull()
    await userEvent.click(within(screen.getByRole('heading',{name:'Snack'}).closest('article')!).getByRole('button',{name:'Save from Cedar'}))
    await screen.findByText('Expense saved',{selector:'.money-state'})
    first.unmount();mount()
    expect(await screen.findByText(/part of a purchase list/i)).toBeVisible()
    const blank=within(screen.getByText(/part of a purchase list/i).closest('article')!)
    expect(blank.queryByRole('button')).toBeNull()
    await userEvent.click(await screen.findByRole('button',{name:'Continue preparing drafts'}))
    expect(await screen.findByText(/5 separate drafts prepared/i,{selector:'.money-reply p'})).toBeVisible()
    expect([...rows.values()].map(r=>r.text)).toEqual([original,...lines])
    expect(rows.get(child.id)?.status).toBe('confirmed')
    expect(vi.mocked(diary.addDiary).mock.calls.filter(c=>c[1]===lines[1]).map(c=>c[0])).toEqual([unfinished.id,unfinished.id])
    expect(vi.mocked(diary.patchDiary).mock.calls.filter(c=>c[0].id===child.id)).toHaveLength(1)
    expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1);expect(diary.confirmDiary).toHaveBeenCalledTimes(1)
  })

  it('retains the model result if both the plan acknowledgement and its follow-up read are lost',async()=>{
    vi.mocked(diary.patchDiary).mockImplementationOnce(async(row,status,draft,reply)=>{
      rows.set(row.id,{...row,status,draft,reply,version:row.version+1});throw new Error('lost acknowledgement')
    })
    vi.mocked(diary.getDiary).mockRejectedValueOnce(new Error('offline'))
    mount();await screen.findByRole('textbox',{name:'Payment or question'});submit()
    await userEvent.click(await screen.findByRole('button',{name:'Retry preparing drafts'}))
    expect(await screen.findByText(/5 separate drafts prepared/i,{selector:'.money-reply p'})).toBeVisible()
    expect(rows.size).toBe(6);expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1);expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it.each([true,false])('honors an explicitly grounded single-card alias only on a marked server result (marker=%s)',async(marked)=>{
    const aliasCtx={...ctx,accounts:[ctx.accounts[0],{...ctx.accounts[1],name:'Cedar Platinum'}]}
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'draft',text:'Review',title:'Review',draft:plan.items[0].draft,...(marked?{account_grounded:true}:{})})
    mount(false,aliasCtx);await screen.findByRole('textbox',{name:'Payment or question'});submit(lines[0])
    await screen.findByRole('heading',{name:'Snack'})
    if(marked) expect(screen.getByRole('button',{name:'Save from Cedar Platinum'})).toBeEnabled()
    else expect(screen.getByRole('group',{name:'Which credit card did you use?'})).toBeVisible()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('does not substitute the sole account for an unresolved tender on a verified batch',async()=>{
    mount(false,{...ctx,accounts:[ctx.accounts[0]]});await screen.findByRole('textbox',{name:'Payment or question'});submit()
    await screen.findByText(/5 separate drafts prepared/i,{selector:'.money-reply p'})
    const tea=within(screen.getByRole('heading',{name:'Tea'}).closest('article')!)
    expect(tea.getByRole('group',{name:'Which account did you pay from?'})).toBeVisible()
    expect(tea.getByRole('button',{name:'Save expense'})).toBeDisabled()
    const snack=within(screen.getByRole('heading',{name:'Snack'}).closest('article')!)
    expect(snack.getByText('No credit cards added yet.')).toBeVisible()
    expect(snack.queryByRole('button',{name:'Save from Birch'})).toBeNull()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })

  it('does not interpret a list without consent and never falls back to client splitting',async()=>{
    vi.mocked(diary.getMoneyAgentStatus).mockResolvedValue({configured:true,private_reports:true,provider:'Gemini',model:'fixture'})
    mount();await screen.findByRole('textbox',{name:'Payment details'});submit()
    expect(await screen.findByRole('button',{name:'Add transaction details'})).toBeVisible()
    expect([...rows.values()].map(r=>r.text)).toEqual([original]);expect(diary.runMoneyAgent).not.toHaveBeenCalled()
    expect(diary.patchDiary).not.toHaveBeenCalled();expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
  it('accepts an ordinary clarification for multiline text without creating any children',async()=>{
    vi.mocked(diary.runMoneyAgent).mockResolvedValue({kind:'clarify',title:'One detail',text:'Is this a question or a list?',rows:[]})
    mount();await screen.findByRole('textbox',{name:'Payment or question'})
    const question='The first receipt was 120.\nWas the second one 160?'
    submit(question);await screen.findByRole('button',{name:'Add a detail'})
    expect([...rows.values()].map(r=>r.text)).toEqual([question]);expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1)
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
  it('never materializes model-suggested drafts from a dashboard question',async()=>{
    vi.spyOn(diary,'getMoneyOverview').mockResolvedValue({month:'2026-12',income_paise:0,spend_paise:0,income_count:0,expense_count:0,merchants:[],entries:[],source_count:0,has_more:false})
    mount(true);await screen.findByRole('textbox',{name:'Ask about this view'});submit()
    expect(await screen.findByText('This view is read-only. Open Money chat to record a payment.')).toBeInTheDocument()
    expect([...rows.values()].map(r=>r.text)).toEqual([original]);expect(diary.runMoneyAgent).toHaveBeenCalledTimes(1)
    expect(diary.patchDiary).not.toHaveBeenCalled();expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
})
