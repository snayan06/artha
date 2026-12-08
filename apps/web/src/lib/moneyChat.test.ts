import { afterEach, describe, it, expect, vi } from 'vitest'
import * as api from './api'
import { confirmDiary, getPrivateReport, indiaDate, runMoneyAgent, type DiaryRow } from './moneyChat'
import type { TransactionDraft } from '../types'

const turn = '30000000-0000-4000-8000-000000000001'
describe('saving a reviewed chat expense', () => {
  afterEach(() => vi.restoreAllMocks())
  it('includes the reviewed envelope for selected tags only', async () => {
    const call = vi.spyOn(api,'request').mockResolvedValue({match:null})
    const row: DiaryRow = {id:turn,text:'145 office lunch',status:'pending',version:2,created_at:'2026-12-01T08:30:00Z',updated_at:'2026-12-01T08:30:00Z',reply:null,draft:null,receipt_id:null}
    const draft: TransactionDraft = {kind:'debit',merchant:'Paratha',amountPaise:14500,occurredAt:'2026-12-01',
      account:'Practice bank',sourceAccountId:'account',category:'Food & Dining',sourceText:row.text,note:'',memberSplits:[],confidence:'review',
      tags:[{name:'Work Meal',normalizedName:'work meal',selected:true,confidence:.5,source:'model_suggested',reviewStatus:'needs_review'}]}
    await confirmDiary(row,draft)
    await confirmDiary(row,{...draft,tags:[]})
    const bodies = call.mock.calls.filter(([url])=>url.endsWith('/confirm')).map(([,init])=>JSON.parse(String(init?.body)))
    expect(bodies[0]).toMatchObject({version:2,draft:{amount_paise:14500,metadata:{version:1,evidence:{},attributes:[]},tags:[{normalized_name:'work meal',review_status:'reviewed'}]}})
    expect(bodies[1].draft.metadata).toBeNull()
  })
})
const scope = { month: '2026-11' }
const event = (type: string, data: object) => 'event: ' + type + '\r\ndata: ' + JSON.stringify({turn_id: turn, ...data}) + '\r\n\r\n'
function stream(s: string) {
  const bytes = new TextEncoder().encode(s)
  // Deliberately split framing boundaries and UTF-8 ₹/é across chunks.
  return new Response(new ReadableStream({start(c) {
    for(let i=0;i<bytes.length;i+=3) c.enqueue(bytes.slice(i,i+3))
    c.close()
  }}))
}
describe('Money Chat stream',()=>{
  afterEach(()=>vi.restoreAllMocks())
  it('uses the Indian calendar date on either side of midnight',()=>{
    expect(indiaDate(new Date('2026-11-30T18:29:59Z'))).toBe('2026-11-30')
    expect(indiaDate(new Date('2026-11-30T18:30:00Z'))).toBe('2026-12-01')
  })
  it('accepts only a finished typed card for the same turn',async()=>{
    const card={kind:'answer',title:'Recorded spending',text:'Café: ₹275.',amount_paise:27500,rows:[{id:'receipt-1',label:'Café',amount_paise:27500}]}
    const req=vi.spyOn(api,'openMoneyStream').mockResolvedValue(stream(event('progress',{text:'Checking entries'})+event('result',card)))
    const progress=vi.fn(), signal=new AbortController().signal
    expect(await runMoneyAgent(turn,'How much?',scope,signal,progress)).toMatchObject(card)
    expect(req).toHaveBeenCalledWith({turn_id:turn,message:'How much?',scope,allow_private_model:true},signal)
    expect(progress).toHaveBeenCalledWith('Checking entries')
  })
  it.each(['capacity','timeout'])('keeps %s separate from an unclear financial message',async(code)=>{
    vi.spyOn(api,'openMoneyStream').mockResolvedValue(stream(event('error',{code,text:'Safe retry.'})))
    await expect(runMoneyAgent(turn,'40 chai',scope,new AbortController().signal,()=>{})).rejects.toMatchObject({reason:code})
  })
  const purchase={text:'Mock café 85',draft:{kind:'expense',description:'Mock café',amount_paise:8500,occurred_on:'2026-12-06'}}
  it('accepts a validated batch result without rewriting the original input',async()=>{
    const result={kind:'batch_draft',items:[purchase,{...purchase,text:'85 sample juice'}]}
    const request=vi.spyOn(api,'openMoneyStream').mockResolvedValue(stream(event('result',{result})))
    const input='6th dec\nMock café 85\n85 sample juice'
    await expect(runMoneyAgent(turn,input,scope,new AbortController().signal,()=>{})).resolves.toEqual(result)
    expect(request.mock.calls[0][0]).toMatchObject({message:input})
  })
  it.each([
    [purchase],[...Array(9).fill(purchase)],[purchase,{...purchase,text:' '}],
    [purchase,{...purchase,draft:{...purchase.draft,kind:'transfer'}}],
    [purchase,{...purchase,draft:{...purchase.draft,occurred_on:'2026-02-31'}}],
    [purchase,{...purchase,draft:{...purchase.draft,amount_paise:85.5}}],
  ].map(items=>({items})))('rejects the entire malformed or out-of-bounds batch',async({items})=>{
    vi.spyOn(api,'openMoneyStream').mockResolvedValue(stream(event('result',{kind:'batch_draft',items})))
    await expect(runMoneyAgent(turn,'Example',scope,new AbortController().signal,()=>{})).rejects.toThrow('Unverified')
  })
  it.each([
    [event('result',{turn_id:'other'}),'Mismatched'],
    [event('result',{kind:'answer',title:'Bad',text:'Untrusted',rows:[{id:'a',label:'A',amount_paise:1.5}]}),'Unverified'],
    [event('error',{text:'Unavailable'}),'could not finish'],
    [event('progress',{text:'Checking entries'}),'disconnected']
  ])('rejects incomplete, mismatched, or invalid answers',async(response,hint)=>{
    vi.spyOn(api,'openMoneyStream').mockResolvedValue(stream(response))
    await expect(runMoneyAgent(turn,'My month?',scope,new AbortController().signal,()=>undefined)).rejects.toThrow(hint)
  })
})

describe('private ledger reports', () => {
  afterEach(() => vi.restoreAllMocks())
  const card = {kind:'answer',title:'Spending',text:'One receipt.',rows:[]}
  it('sends the selected report and filters only to the private ledger endpoint',async()=>{
    const call=vi.spyOn(api,'request').mockResolvedValue(card)
    const filtered={month:'2026-11',account_id:'my-account',category:'Market',search:'private query'}
    await expect(getPrivateReport('merchants',filtered)).resolves.toEqual(card)
    expect(call.mock.calls.map(([path,init])=>[path,JSON.parse(String(init?.body))])).toEqual([
      ['/api/v1/money-chat/assistant/report',{question:'merchants',scope:filtered}],
    ])
  })
  it('rejects an unverified report',async()=>{
    vi.spyOn(api,'request').mockResolvedValue({kind:'draft',draft:{}})
    await expect(getPrivateReport('spending',scope)).rejects.toThrow('verified')
  })
})
