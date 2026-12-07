import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import { readReview, previousMonth, type MonthlyReport, type ReviewEntry } from '../lib/monthlyReview'
import MonthlyReviewPage from './MonthlyReviewPage'

vi.mock('../lib/monthlyReview', async original => ({...await original<typeof import('../lib/monthlyReview')>(),readReview:vi.fn()}))
vi.mock('../lib/moneyChat',()=>({indiaDate:()=> '2026-12-07'}))
const load=vi.mocked(readReview)
const empty=(month:string):MonthlyReport=>({month,purchase_count:0,spend_paise:0,income_paise:0,refund_paise:0,card_repaid_paise:0,categories:[],other_activity:[]})
const entry:ReviewEntry={id:'a',date:'2026-12-05',kind:'expense',label:'Shared lunch',account:'Sample card',destination_account:null,amount_paise:9000,personal_share_paise:4500}
function mount(initialMonth?:string){return render(<RouterProvider><MonthlyReviewPage initialMonth={initialMonth}/></RouterProvider>)}
describe('monthly money review',()=>{
  beforeEach(()=>{window.history.replaceState(null,'','/money/review');load.mockReset()})
  afterEach(()=>{cleanup();window.history.replaceState(null,'','/')})
  it('defaults to the last finished month in India and offers current month from empty state',async()=>{
    load.mockImplementation(async m=>empty(m));mount()
    expect(await screen.findByText('No recorded activity for November 2026')).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'View this month'}))
    expect(await screen.findByText('No recorded activity for December 2026')).toBeVisible()
    expect(screen.getByText(/Month to date through 7 Dec/)).toBeVisible()
    expect(window.location.search).toBe('?month=2026-12')
    expect(previousMonth('2027-01')).toBe('2026-12')
  })
  it('keeps owner share separate from total paid, refunds and paired payments',async()=>{
    load.mockResolvedValue({...empty('2026-12'),purchase_count:1,spend_paise:4500,refund_paise:1500,card_repaid_paise:8000,
      categories:[{label:'Food',amount_paise:4500,entries:[entry]}],other_activity:[
        {...entry,id:'b',kind:'refund',label:'Returned item',amount_paise:1500,personal_share_paise:1500},
        {...entry,id:'c',kind:'card_repayment',label:'Card bill',account:'Sample bank',destination_account:'Sample card',amount_paise:8000,personal_share_paise:null}]})
    mount('2026-12')
    const focus=await screen.findByRole('region',{name:'Recorded spending'})
    expect(within(focus).getByText('₹45')).toBeVisible()
    expect(screen.getByText('your share of ₹90')).toBeVisible()
    expect(screen.getByText(/Sample bank → Sample card/)).toBeVisible()
    expect(screen.getByRole('heading',{name:'Other activity'})).toBeVisible()
    expect(window.location.search).toBe('?month=2026-12')
  })
  it('does not display stale results, and distinguishes an error from an empty month',async()=>{
    let finish!:(x:MonthlyReport)=>void
    load.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(empty('2026-09'))
    window.history.replaceState(null,'','/money/review?month=2030-01')
    mount();expect(load.mock.calls[0][0]).toBe('2026-11')
    fireEvent.change(screen.getByLabelText('Report month'),{target:{value:'2026-09'}})
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
    await act(async()=>finish(empty('2026-11')))
    expect(screen.queryByText(/No recorded activity/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'Try again'}))
    expect(await screen.findByText('No recorded activity for September 2026')).toBeVisible()
  })
})
