import {useState} from 'react'
import {cleanup, render, screen, waitFor, within} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {RouterProvider} from '../lib/router'
import * as chat from '../lib/moneyChat'
import * as api from '../lib/api'
import {MoneyDashboard} from './MoneyDashboard'
import type {ManagedAccount} from '../types'

const base:chat.Overview={month:'2026-11',income_count:0,income_paise:0,expense_count:1001,spend_paise:50000,source_count:1001,has_more:true,entries:[],merchants:[],
  categories:[{label:'Transport',amount_paise:32500,source_count:701},{label:'Food & Dining',amount_paise:17500,source_count:300}]}
const bank:ManagedAccount={id:'a',name:'Everyday',kind:'bank',currentBalancePaise:63800,currency:'INR',isArchived:false,openingBalancePaise:63800,creditLimitPaise:null,statementDay:null,paymentDueDay:null}
function Harness(){
  const [scope,setScope]=useState<chat.Scope>({month:'2026-11'})
  return <RouterProvider><MoneyDashboard scope={scope} setScope={setScope} ctx={{categories:[],accounts:[]}} refresh={0} onOpen={vi.fn()}>Report tools</MoneyDashboard></RouterProvider>
}
afterEach(()=>{cleanup();vi.restoreAllMocks()})
describe('monthly overview',()=>{
  it('uses complete server group totals, readable rupees and a category drill, not the page of entries',async()=>{
    const overview=vi.spyOn(chat,'getMoneyOverview').mockResolvedValue(base)
    const accounts=vi.spyOn(api,'getManagedAccounts').mockResolvedValue([bank,{...bank,id:'c',name:'Everyday card',kind:'credit_card',currentBalancePaise:-2000}])
    render(<Harness/>)
    const group=await screen.findByRole('region',{name:'Spending by category'})
    expect(within(group).getByRole('button',{name:'Transport ₹325'})).toBeVisible()
    expect(within(group).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByRole('button',{name:'Recorded income Not recorded'})).toBeVisible()
    const balances=screen.getByRole('region',{name:'Tracked account balances'})
    const expand=within(balances).getByRole('button',{name:/Current balances/})
    if(expand.getAttribute('aria-expanded')==='false') await userEvent.click(expand)
    expect(within(balances).getByText('₹638')).toBeVisible()
    expect(within(balances).getByText('Card amount owed')).toBeVisible()
    await userEvent.click(within(group).getByRole('button',{name:'Food & Dining ₹175'}))
    await waitFor(()=>expect(overview).toHaveBeenLastCalledWith({month:'2026-11',category:'Food & Dining'},0))
    expect(accounts).toHaveBeenCalledTimes(1)
  })
  it('keeps a failed balance load distinct from a zero, and offers retry',async()=>{
    vi.spyOn(chat,'getMoneyOverview').mockResolvedValue(base)
    vi.spyOn(api,'getManagedAccounts').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    render(<Harness/>)
    const balances=screen.getByRole('region',{name:'Tracked account balances'})
    const expand=within(balances).getByRole('button',{name:/Current balances/})
    if(expand.getAttribute('aria-expanded')==='false') await userEvent.click(expand)
    await userEvent.click(await within(balances).findByRole('button',{name:'Retry balances'}))
    expect(await within(balances).findByText('No active accounts yet.')).toBeVisible()
    expect(within(balances).queryByText('₹0')).not.toBeInTheDocument()
  })
  it('keeps account details behind a single control on a phone and resets a category without changing month',async()=>{
    vi.spyOn(chat,'getMoneyOverview').mockResolvedValue(base)
    vi.spyOn(api,'getManagedAccounts').mockResolvedValue([bank])
    render(<Harness/>)
    const chart=await screen.findByRole('region',{name:'Spending by category'})
    const expander=await screen.findByRole('button',{name:/Current balances.*All dates.*1 account/})
    expect(expander).toHaveAttribute('aria-expanded','false')
    expect(screen.getByText('Everyday')).not.toBeVisible()
    expect(chart.compareDocumentPosition(expander)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(expander); expect(screen.getByText('Everyday')).toBeVisible()
    await userEvent.click(within(chart).getByRole('button',{name:'Transport ₹325'}))
    await userEvent.click(screen.getByRole('button',{name:'Reset view'}))
    expect(chat.getMoneyOverview).toHaveBeenLastCalledWith({month:'2026-11'},0)
  })
  it('sends the primary Add and drafts actions to their actual destination',async()=>{
    vi.spyOn(chat,'getMoneyOverview').mockResolvedValue(base)
    vi.spyOn(api,'getManagedAccounts').mockResolvedValue([])
    render(<Harness/>)
    await userEvent.click(screen.getByRole('button',{name:'Add entry'}))
    expect(window.location.pathname).toBe('/add')
    expect(window.history.state).toEqual({manual:true})
    await userEvent.click(screen.getByRole('button',{name:/Review unsaved drafts/}))
    expect(window.location.pathname).toBe('/money')
    expect(window.history.state).toEqual({pendingOnly:true})
  })
})
