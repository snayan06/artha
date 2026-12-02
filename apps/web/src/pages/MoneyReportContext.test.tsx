import {afterEach,describe,expect,it,vi} from 'vitest'
import {cleanup,render,screen} from '@testing-library/react'
import {MoneyAnswer} from './MoneyAssistantPanel'
import {priorChatReport,previousReport,type AnswerCard,type DiaryRow} from '../lib/moneyChat'
const base:AnswerCard={kind:'answer',title:'Recorded spending',text:'From confirmed entries.',rows:[],amount_paise:14500,operation:'spending',scope:{month:'2026-12',category:'Food & Dining',account_id:'bank'},scope_label:'Food & Dining · December 2026 · Practice bank',calculated_at:'2026-12-02T06:30:00Z',surface:'chat'}
const row:DiaryRow={id:'A',created_at:'2026-12-02T06:30:00Z',status:'answered',draft:base,text:'my spending',reply:null,receipt_id:null,version:1,updated_at:'2026-12-02T06:30:00Z'}
const next={...row,id:'B',created_at:'2026-12-02T06:31:00Z'}
afterEach(cleanup)
describe('saved report evidence',()=>{
  it('shows the same scope, amount and snapshot time from persisted JSON',()=>{
    render(<MoneyAnswer card={JSON.parse(JSON.stringify(base))} open={vi.fn()}/>)
    expect(screen.getByText('₹145')).toBeVisible()
    expect(screen.getByText(base.scope_label!)).toBeVisible()
    expect(screen.getByText(/2 Dec 2026.*IST.*snapshot/)).toBeVisible()
  })
  it('keeps only operation and filters of the immediate preceding chat answer',()=>{
    expect(priorChatReport([next,row],next)).toEqual({operation:'spending',scope:base.scope})
    for(const draft of [{...base,surface:'dashboard'},null,{...base,scope:{month:'bad'}},{...base,operation:'invalid'}])expect(priorChatReport([{...row,draft}],next)).toBeUndefined()
    expect(priorChatReport([{...next,id:'C',created_at:'2026-12-03T00:00:00Z'}, {...row,id:'Z',draft:null,status:'pending'},row],next)).toBeUndefined()
    expect(previousReport({...base,kind:'clarify'})).toBeUndefined()
  })
})
