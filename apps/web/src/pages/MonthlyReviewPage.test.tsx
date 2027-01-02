import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import { readReview, readMonthlyStory, previousMonth, type MonthlyReport, type MonthlyStory, type ReviewEntry } from '../lib/monthlyReview'
import { request } from '../lib/api'
import MonthlyReviewPage from './MonthlyReviewPage'

vi.mock('../lib/monthlyReview', async original => ({...await original<typeof import('../lib/monthlyReview')>(),readReview:vi.fn(),readMonthlyStory:vi.fn()}))
vi.mock('../lib/api',()=>({request:vi.fn()}))
vi.mock('../lib/moneyChat',()=>({indiaDate:()=> '2026-12-07'}))
const load=vi.mocked(readReview)
const empty=(month:string):MonthlyReport=>({month,purchase_count:0,spend_paise:0,income_paise:0,refund_paise:0,card_repaid_paise:0,categories:[],other_activity:[]})
const entry:ReviewEntry={id:'a',date:'2026-12-05',kind:'expense',label:'Shared lunch',account:'Sample card',destination_account:null,amount_paise:9000,personal_share_paise:4500}
const populated=(month:string):MonthlyReport=>({...empty(month),purchase_count:1,spend_paise:4500,categories:[{label:'Food',amount_paise:4500,entries:[entry]}]})
const calculated:MonthlyStory={mode:'calculated',paragraphs:[{text:'Example finding.',entries:['a','absent']}],previous_spend_paise:9100,previous_purchase_count:3,comparison_available:false}
function mount(initialMonth?:string){return render(<RouterProvider><MonthlyReviewPage initialMonth={initialMonth}/></RouterProvider>)}
describe('monthly money review',()=>{
  beforeEach(()=>{window.history.replaceState(null,'','/money/review');load.mockReset();vi.mocked(readMonthlyStory).mockReset().mockResolvedValue(calculated);vi.mocked(request).mockReset()})
  afterEach(()=>{cleanup();window.history.replaceState(null,'','/')})
  it('defaults to the last finished month in India and offers current month from empty state',async()=>{
    load.mockImplementation(async m=>empty(m));mount()
    expect(await screen.findByText('No recorded activity for November 2026')).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'View this month'}))
    expect(await screen.findByText('No recorded activity for December 2026')).toBeVisible()
    expect(screen.getByText(/Month to date through 7 Dec/)).toBeVisible()
    expect(window.location.search).toBe('?month=2026-12')
    expect(previousMonth('2027-01')).toBe('2026-12')
    expect(readMonthlyStory).not.toHaveBeenCalled()
  })
  it('keeps owner share separate from total paid, refunds and paired payments',async()=>{
    load.mockResolvedValue({...empty('2026-12'),purchase_count:1,spend_paise:4500,refund_paise:1500,card_repaid_paise:8000,
      categories:[{label:'Food',amount_paise:4500,entries:[entry]}],other_activity:[
        {...entry,id:'b',kind:'refund',label:'Returned item',amount_paise:1500,personal_share_paise:1500},
        {...entry,id:'c',kind:'card_repayment',label:'Card bill',account:'Sample bank',destination_account:'Sample card',amount_paise:8000,personal_share_paise:null}]})
    mount('2026-12')
    const focus=await screen.findByRole('region',{name:'Recorded spending'})
    expect(within(focus).getByText('₹45')).toBeVisible()
    const ledger=screen.getByText('View all 3 confirmed entries')
    fireEvent.click(ledger)
    const list=within(ledger.parentElement!)
    expect(list.getByText('your share of ₹90')).toBeVisible()
    expect(list.getByText(/Sample bank → Sample card/)).toBeVisible()
    expect(screen.getByRole('heading',{name:'Card bills'})).toBeVisible()
    expect(window.location.search).toBe('?month=2026-12')
  })
  it('loads the story automatically, opens verified sources and avoids comparing incomplete data',async()=>{
    load.mockResolvedValue(populated('2026-11'));mount('2026-11')
    expect(await screen.findByText('Example finding.')).toBeVisible()
    expect(readMonthlyStory).toHaveBeenCalledWith('2026-11',expect.any(AbortSignal))
    expect(screen.getByText(/not enough comparable data/)).toBeVisible()
    expect(screen.queryByText('₹91')).not.toBeInTheDocument()
    const sources=screen.getByText('Supporting entries (1)')
    fireEvent.click(sources)
    fireEvent.click(within(sources.parentElement!).getByRole('button',{name:/Open entry: Shared lunch/}))
    expect(window.location.pathname).toBe('/transactions')
    expect(window.history.state.selectedTransactionId).toBe('a')
  })
  it('keeps the ledger usable when the story fails and retries the same month',async()=>{
    load.mockResolvedValue(populated('2026-11'))
    vi.mocked(readMonthlyStory).mockRejectedValueOnce(new Error()).mockResolvedValueOnce({...calculated,mode:'analyst',comparison_available:true})
    mount('2026-11');fireEvent.click(await screen.findByRole('button',{name:'Retry story'}))
    expect(await screen.findByText('Gemini analysis of recorded figures')).toBeVisible()
    expect(screen.getByText('₹91')).toBeVisible()
    expect(screen.getByText('View all 1 confirmed entry')).toBeVisible()
  })
  it('does not show a late story after changing months',async()=>{
    let finish!:(value:MonthlyStory)=>void
    load.mockImplementation(async m=>populated(m))
    vi.mocked(readMonthlyStory).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    mount('2026-11');await screen.findByText('Preparing your monthly story…')
    fireEvent.change(screen.getByLabelText('Report month'),{target:{value:'2026-10'}})
    await screen.findByText('Example finding.')
    await act(async()=>finish({...calculated,paragraphs:[{text:'Previous selection.',entries:[]}]}))
    expect(screen.queryByText('Previous selection.')).not.toBeInTheDocument()
  })
  it('downloads the selected month or a valid custom range without generating a second story',async()=>{
    load.mockResolvedValue(populated('2026-12'))
    vi.mocked(request).mockResolvedValue({html:'<h1>Example</h1>',filename:'sample.html'})
    const objectUrl=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test')
    const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
    try{
      mount('2026-12');fireEvent.click(await screen.findByRole('button',{name:'Download monthly HTML report'}))
      expect(await screen.findByText(/Download requested/)).toBeVisible()
      expect(request).toHaveBeenCalledWith('/api/v1/money-chat/monthly-story-export?month=2026-12',{cache:'no-store'})
      fireEvent.click(screen.getByText('Explore or export a custom date range'))
      fireEvent.change(screen.getByLabelText('From'),{target:{value:'2026-12-08'}})
      expect(screen.getByRole('button',{name:'Download date range as HTML'})).toBeDisabled()
      fireEvent.change(screen.getByLabelText('From'),{target:{value:'2026-12-03'}})
      await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Download date range as HTML'})))
      expect(request).toHaveBeenCalledWith('/api/v1/money-chat/review-export?start=2026-12-03&end=2026-12-07',{cache:'no-store'})
      expect(click).toHaveBeenCalledTimes(2)
    } finally {click.mockRestore();objectUrl.mockRestore()}
  })
  it('requests insights only for an explicitly selected custom period and opens the supporting purchase',async()=>{
    load.mockResolvedValue(populated('2026-12'))
    vi.mocked(request).mockResolvedValue({mode:'analyst',findings:[{key:'f0',label:'Sample groceries',count:1,amount_paise:4500,denominator_paise:6500,entries:['sample-entry']}]})
    mount('2026-12');await screen.findByText('Example finding.')
    fireEvent.click(screen.getByText('Explore or export a custom date range'))
    expect(screen.queryByRole('button',{name:'Generate insights'})).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('From'),{target:{value:'2026-12-03'}})
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button',{name:'Generate insights'}))
    expect(await screen.findByText('2026-12-03 to 2026-12-07 · Selected by Gemini')).toBeVisible()
    expect(request).toHaveBeenCalledWith('/api/v1/money-chat/review-insights?start=2026-12-03&end=2026-12-07&allow_gemini=true',{method:'POST',cache:'no-store',signal:expect.any(AbortSignal)})
    fireEvent.click(screen.getByText('Sample groceries · ₹45'))
    expect(screen.getByText('1 purchase · ₹45 of ₹65 recorded personal spending.')).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'View purchase 1'}))
    expect(window.history.state.selectedTransactionId).toBe('sample-entry')
  })
  it('cancels stale range insights and clears completed findings when dates change',async()=>{
    load.mockResolvedValue(populated('2026-12'))
    let finish!:(value:unknown)=>void
    vi.mocked(request).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValueOnce({mode:'calculated',findings:[]})
    mount('2026-12');await screen.findByText('Example finding.')
    fireEvent.click(screen.getByText('Explore or export a custom date range'))
    const date=screen.getByLabelText('From')
    fireEvent.change(date,{target:{value:'2026-12-03'}})
    fireEvent.click(screen.getByRole('button',{name:'Generate insights'}))
    fireEvent.change(date,{target:{value:'2026-12-04'}})
    expect(vi.mocked(request).mock.calls[0][1]?.signal?.aborted).toBe(true)
    await act(async()=>finish({mode:'analyst',findings:[]}))
    expect(screen.queryByRole('region',{name:'Custom range insights'})).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'Generate insights'}))
    expect(await screen.findByText('2026-12-04 to 2026-12-07 · Calculated from your ledger')).toBeVisible()
    fireEvent.change(date,{target:{value:'2026-12-05'}})
    expect(screen.queryByRole('region',{name:'Custom range insights'})).not.toBeInTheDocument()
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
