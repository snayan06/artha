import { webcrypto } from 'node:crypto'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import * as api from '../lib/api'
import * as diary from '../lib/moneyChat'
import type { AgentBatch, DiaryRow } from '../lib/moneyChat'
import type { CaptureContext, ManagedAccount } from '../types'
import { MoneyChatPage } from './MoneyChatPage'

const parentId='af2bd5c5-191b-4922-8f07-b84029ef2819'
const at='2025-05-05T12:00:00Z'
const bank={id:'bank',name:'Practice bank',kind:'bank' as const,currency:'INR',isArchived:false,
  openingBalancePaise:0,currentBalancePaise:0,creditLimitPaise:null,statementDay:null,paymentDueDay:null}
const accounts:ManagedAccount[]=[bank,{...bank,id:'dollar',name:'Dollar wallet',currency:'USD'},{...bank,id:'archived',name:'Old account',isArchived:true}]
const ctx:CaptureContext={accounts,categories:[{id:'food',name:'Food',kind:'expense'}]}
const expense=(description:string,amount_paise=1250)=>({text:description,comparison:'missing' as const,
  draft:{kind:'expense' as const,description,amount_paise,category:'Food',account_id:'bank',occurred_on:'2025-05-04'}})
const paid=(r:DiaryRow):DiaryRow=>({...r,status:'confirmed',receipt_id:'receipt-'+r.id,version:r.version+1,draft:{kind:'expense'}})
const records=new Map<string,DiaryRow>()
let hidden=new Set<string>()
function mount(){return render(<RouterProvider><MoneyChatPage ownerId="review-list-fixture" members={[]} context={ctx} onConfirmed={()=>{}} onAccountChanged={()=>{}}/></RouterProvider>)}
async function open(){await userEvent.click((await screen.findAllByRole('button',{name:'Review purchases together'})).at(-1)!);await screen.findByRole('button',{name:'Select all ready purchases'})}
async function selectAll(){await userEvent.click(screen.getByRole('button',{name:'Select all ready purchases'}))}
async function prepare(plan:AgentBatch){
  const parent:DiaryRow={id:parentId,status:'answered',version:3,text:'Practice list',created_at:at,updated_at:at,
    receipt_id:null,draft:plan,reply:'Your drafts are ready.'}
  records.set(parentId,parent)
  const children:DiaryRow[]=[]
  for(const [index,item] of plan.items.entries()){
    const id=await diary.batchChildId(parentId,index)
    const common={batchParent:parentId,listReviewV1:true}
    const row:DiaryRow={...parent,id,text:item.text,status:'pending',version:2,created_at:at.replace('00Z',String(index+1).padStart(2,'0')+'Z'),
      reply:null,draft:item.needs_review?{...common,format:'unverified-line-v1'}:{...common,format:'review-v1',
        comparison:item.comparison,match_context:item.match_context,accountGroundedV1:!!item.draft.account_id,value:{
        kind:item.draft.kind==='income'?'credit':'debit',merchant:item.draft.description,amountPaise:item.draft.amount_paise,
        category:item.draft.category,sourceAccountId:item.draft.account_id,account:accounts.find(a=>a.id===item.draft.account_id)?.name || '',
        occurredAt:item.draft.occurred_on,occurredTimeIST:item.draft.occurred_time,note:'',memberSplits:[],tags:[],sourceText:item.text}}}
    records.set(id,row);children.push(row)
  }
  return children
}
const report=(...items:AgentBatch['items']):AgentBatch=>({kind:'batch_draft',reconciliation:'Ledger comparison: one earlier receipt is already recorded.',items})
describe('explicit selected purchase confirmation',()=>{
  beforeAll(()=>{if(!crypto.subtle)Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true})})
  beforeEach(()=>{
    records.clear();hidden=new Set();window.history.replaceState(null,'','/money')
    vi.spyOn(api,'getManagedAccounts').mockResolvedValue(accounts)
    vi.spyOn(diary,'getMoneyAgentStatus').mockResolvedValue({configured:false,private_reports:false,provider:'',model:''})
    vi.spyOn(diary,'listDiary').mockImplementation(async()=>({items:[...records.values()].filter(r=>!hidden.has(r.id)).reverse(),has_more:!!hidden.size}))
    vi.spyOn(diary,'getDiary').mockImplementation(async id=>{const r=records.get(id);if(!r)throw new Error('not found');return r})
    vi.spyOn(diary,'confirmDiary').mockImplementation(async row=>{const r=paid(row);records.set(r.id,r);return r})
    vi.spyOn(diary,'patchDiary').mockImplementation(async(row,status,draft,reply)=>{const r={...row,status,draft,reply,version:row.version+1};records.set(r.id,r);return r})
  })
  afterEach(()=>{cleanup();vi.restoreAllMocks()})

  it('opens across a history page, starts empty, excludes uncertain entries and confirms only the selected total',async()=>{
    const make=(label:string,changes:Partial<diary.AgentDraft['draft']>)=>{const e=expense(label);return {...e,draft:{...e.draft,...changes}}}
    const [bread,tea]=await prepare(report(expense('Bread',2250),expense('Tea',1250),{...expense('Possible'),comparison:'possible' as const,match_context:'Earlier payment at Cafe'},
      make('Account unknown',{account_id:null}),make('Dollar purchase',{account_id:'dollar'}),make('Old purchase',{account_id:'archived'}),
      make('Needs category',{category:null}),make('Future',{occurred_on:'2099-01-01'}),make('Refund',{kind:'income',description:'Refund from Cafe'})))
    hidden=new Set([parentId,bread.id])
    mount();await open()
    expect(screen.getByLabelText('Current draft counts')).toHaveTextContent('2 ready · 0 saved from this list · 7 to review')
    await userEvent.click(screen.getByText('Original ledger check'))
    expect(screen.getByText(/one earlier receipt is already recorded/)).toBeVisible()
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getByRole('button',{name:'Confirm 0 selected · ₹0'})).toBeDisabled()
    expect(screen.getByText('Possible match: Earlier payment at Cafe')).toBeVisible()
    await selectAll()
    expect(screen.getByRole('button',{name:'Confirm 2 selected · ₹35'})).toBeEnabled()
    await userEvent.click(screen.getByRole('checkbox',{name:/Bread/}))
    expect(diary.confirmDiary).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button',{name:'Confirm 1 selected · ₹12.5'}))
    expect(await screen.findByText(/1 of 1 selected purchases confirmed/)).toBeVisible()
    expect(diary.confirmDiary).toHaveBeenCalledExactlyOnceWith(tea,expect.objectContaining({merchant:'Tea',sourceAccountId:'bank',amountPaise:1250}))
    expect(records.get(bread.id)?.status).toBe('pending')
    expect(screen.getByLabelText('Current draft counts')).toHaveTextContent('1 ready · 1 saved from this list · 7 to review')
    await userEvent.click(screen.getByRole('button',{name:'View in Activity'}))
    expect(window.location.pathname).toBe('/transactions')
    expect(window.history.state).toEqual({selectedTransactionId:paid(tea).receipt_id})
  })
  it('keeps unverified short-list lines out of group confirmation and can open the exact line in chat',async()=>{
    const simple=expense('Short tea')
    await prepare({kind:'batch_draft',items:[{text:simple.text,draft:simple.draft},{text:'Unclear line',needs_review:true}]})
    mount();await open();expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    await userEvent.click(within(screen.getByText('Unclear line').closest('li')!).getByRole('button',{name:'Review in chat'}))
    expect(await screen.findByRole('button',{name:'Review this line'})).toBeVisible()
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
  it('holds a newly discovered duplicate, skips a concurrent receipt and never submits a changed selection',async()=>{
    const [first,possible,edited,done,last]=await prepare(report(...['First','Possible','Edited','Done','Last'].map(s=>expense(s))))
    mount();await open();await selectAll()
    records.set(edited.id,{...edited,version:3});records.set(done.id,paid(done))
    vi.mocked(diary.confirmDiary).mockImplementation(async row=>{
      if(row.id===possible.id)throw new diary.PossibleDuplicate({id:'old',label:'Older expense'})
      const saved=paid(row);records.set(row.id,saved);return saved
    })
    await userEvent.click(screen.getByRole('button',{name:'Confirm 5 selected · ₹62.5'}))
    expect(await screen.findByText(/3 of 5 selected purchases confirmed. 2 left out/)).toBeVisible()
    expect(vi.mocked(diary.confirmDiary).mock.calls.map(args=>[args[0].id,args.length])).toEqual([[first.id,2],[possible.id,2],[last.id,2]])
    expect(records.get(possible.id)?.draft).toMatchObject({comparison:'possible'})
    await userEvent.click(screen.getByRole('button',{name:'Back to chat'}));await open()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByText(/Similar entry already in ledger: Older expense/)).toBeVisible()
  })
  it('stops on an unknown receipt and explicitly resumes only the remaining purchase after a fresh read',async()=>{
    const [first,second,third]=await prepare(report(expense('First'),expense('Second'),expense('Third')))
    mount();await open();await selectAll()
    let lost=false
    vi.mocked(diary.confirmDiary).mockImplementation(async row=>{
      const saved=paid(row);records.set(row.id,saved)
      if(row.id===second.id){lost=true;throw new Error('ack lost')}return saved
    })
    vi.mocked(diary.getDiary).mockImplementation(async id=>{
      if(lost && id===second.id){lost=false;throw new Error('offline')}return records.get(id)!
    })
    await userEvent.click(screen.getByRole('button',{name:'Confirm 3 selected · ₹37.5'}))
    expect(await screen.findByText(/1 of 3 selected purchases confirmed. Saving stopped/)).toBeVisible()
    expect(vi.mocked(diary.confirmDiary).mock.calls.map(args=>args[0].id)).toEqual([first.id,second.id])
    expect(screen.getByRole('button',{name:/^Confirm/})).toBeDisabled()
    await userEvent.click(screen.getByRole('button',{name:'Refresh list'}))
    expect(await screen.findAllByRole('checkbox')).toHaveLength(1)
    expect(screen.getByRole('button',{name:'Confirm 0 selected · ₹0'})).toBeDisabled()
    await selectAll();await userEvent.click(screen.getByRole('button',{name:'Confirm 1 selected · ₹12.5'}))
    expect(await screen.findByText(/1 of 1 selected purchases confirmed/)).toBeVisible()
    expect(vi.mocked(diary.confirmDiary).mock.calls.map(args=>args[0].id)).toEqual([first.id,second.id,third.id])
  })

  it('rechecks account eligibility and the exact selected facts just before posting',async()=>{
    const other={...bank,id:'other',name:'Second bank'}
    const context={...ctx,accounts:[...accounts,other]}
    const e=expense('Changed facts'), old=expense('Changed currency')
    const [changed]=await prepare(report({...e,draft:{...e.draft,account_id:other.id}},old))
    vi.mocked(api.getManagedAccounts).mockResolvedValueOnce([...accounts,other])
      .mockResolvedValueOnce([{...bank,currency:'USD'},other])
    render(<RouterProvider><MoneyChatPage ownerId="facts-fixture" members={[]} context={context} onConfirmed={()=>{}} onAccountChanged={()=>{}}/></RouterProvider>)
    await open();await selectAll()
    const stored=changed.draft as {value:Record<string,unknown>}
    records.set(changed.id,{...changed,draft:{...stored,value:{...stored.value,amountPaise:9900}}})
    await userEvent.click(screen.getByRole('button',{name:'Confirm 2 selected · ₹25'}))
    expect(await screen.findByText(/0 of 2 selected purchases confirmed. 2 left out/)).toBeVisible()
    expect(api.getManagedAccounts).toHaveBeenNthCalledWith(1,{requirePaymentDetails:true})
    expect(api.getManagedAccounts).toHaveBeenNthCalledWith(2,{requirePaymentDetails:true})
    expect(diary.confirmDiary).not.toHaveBeenCalled()
  })
})
