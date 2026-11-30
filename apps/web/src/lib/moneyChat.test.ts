import { afterEach, describe, it, expect, vi } from 'vitest'
import * as api from './api'
import { getPrivateReport, indiaDate, runMoneyAgent, tryAssistantExample } from './moneyChat'

const turn = '30000000-0000-4000-8000-000000000001'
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

describe('private and fictional assistant boundaries', () => {
  afterEach(() => vi.restoreAllMocks())
  const card = {kind:'answer',title:'Spending',text:'One receipt.',rows:[]}
  it('keeps scope on the private endpoint and sends only the preset ID to the model example endpoint',async()=>{
    const call=vi.spyOn(api,'request').mockResolvedValueOnce(card).mockResolvedValueOnce({sample:true,result:card})
    const filtered={month:'2026-11',account_id:'my-account',category:'Market',search:'private query'}
    await expect(getPrivateReport('merchants',filtered)).resolves.toEqual(card)
    await expect(tryAssistantExample('compare')).resolves.toEqual(card)
    expect(call.mock.calls.map(([path,init])=>[path,JSON.parse(String(init?.body))])).toEqual([
      ['/api/v1/money-chat/assistant/report',{question:'merchants',scope:filtered}],
      ['/api/v1/money-chat/assistant/example',{example:'compare'}],
    ])
  })
  it('rejects free text in place of a sample ID before contacting the server',async()=>{
    const call=vi.spyOn(api,'request')
    await expect(tryAssistantExample('my private note' as 'transfer')).rejects.toThrow('listed example')
    expect(call).not.toHaveBeenCalled()
  })
  it('requires the explicit fictional marker and rejects an unverified report',async()=>{
    vi.spyOn(api,'request').mockResolvedValueOnce({sample:false,result:card}).mockResolvedValueOnce({kind:'draft',draft:{}})
    await expect(tryAssistantExample('clarify')).rejects.toThrow('verified')
    await expect(getPrivateReport('spending',scope)).rejects.toThrow('verified')
  })
})
