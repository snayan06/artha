import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,describe,expect,it,vi} from 'vitest'
import {PastedBalanceSnapshot} from './PastedBalanceSnapshot'
import * as api from '../lib/api'
import type {ManagedAccount} from '../types'
const bank:ManagedAccount={name:'Daily Bank',kind:'bank',isArchived:false,id:'daily',currency:'INR',openingBalancePaise:0,currentBalancePaise:10000,creditLimitPaise:null,statementDay:null,paymentDueDay:null}
const card:ManagedAccount={...bank,name:'Daily Card',id:'card',kind:'credit_card',currentBalancePaise:-2003}
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const saved=()=>[{...bank},{...card}]
function preview(rows:string){
  const changed=vi.fn()
  render(<PastedBalanceSnapshot accounts={saved()} today={today} onChanged={changed} onBusy={vi.fn()} onClose={vi.fn()}/>)
  fireEvent.change(screen.getByLabelText('Balance snapshot rows'),{target:{value:rows}})
  fireEvent.click(screen.getByRole('button',{name:'Preview pasted balances'}));return changed
}
afterEach(()=>{cleanup();vi.restoreAllMocks()})
describe('reviewed snapshot',()=>{
  it('preserves omitted accounts and repeats only unverified rows using exactly the same payload/key',async()=>{
    const get=vi.spyOn(api,'getManagedAccounts').mockResolvedValue(saved())
    const adjust=vi.spyOn(api,'reconcileAccountBalance').mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue({...card,currentBalancePaise:-1981})
    const create=vi.spyOn(api,'createManagedAccount').mockResolvedValue({...bank,name:'Savings',id:'savings',currentBalancePaise:0})
    const changed=preview('Daily Card | 19.81\nNew bank: Savings | 0')
    expect(adjust).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled()
    expect(screen.getByText('₹19.81 owed',{exact:false})).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:'Confirm 2 changes'}))
    await screen.findByRole('button',{name:'Retry remaining rows'})
    expect(create).toHaveBeenCalledOnce();expect(create.mock.calls[0][0]).toMatchObject({name:'Savings',kind:'bank',opening_balance_paise:0})
    fireEvent.click(screen.getByRole('button',{name:'Retry remaining rows'}))
    await screen.findByRole('button',{name:'Done'})
    expect(create).toHaveBeenCalledOnce();expect(adjust).toHaveBeenCalledTimes(2)
    expect(adjust.mock.calls[0]).toEqual(adjust.mock.calls[1]);expect(adjust.mock.calls[0][0]).toBe('card')
    expect(adjust.mock.calls[0][1].actualBalancePaise).toBe(-1981);expect(changed).toHaveBeenCalledTimes(2)
  })
  it('rejects a stale balance after review without sending an adjustment',async()=>{
    vi.spyOn(api,'getManagedAccounts').mockResolvedValue([{...bank,currentBalancePaise:99900}])
    const adjust=vi.spyOn(api,'reconcileAccountBalance')
    preview('Daily Bank | 400');fireEvent.click(screen.getByRole('button',{name:'Confirm 1 change'}))
    await waitFor(()=>expect(screen.getByText(/Balance changed since review/)).toBeVisible())
    expect(adjust).not.toHaveBeenCalled()
  })
  it('does not create a new bank if another account with that name appeared after preview, even on retry',async()=>{
    vi.spyOn(api,'getManagedAccounts').mockResolvedValue([...saved(),{...bank,name:'  saVings ',id:'elsewhere'}])
    const create=vi.spyOn(api,'createManagedAccount')
    preview('New bank: Savings | 10')
    fireEvent.click(screen.getByRole('button',{name:'Confirm 1 change'}))
    await screen.findByText(/That account name now exists/)
    fireEvent.click(screen.getByRole('button',{name:'Retry remaining rows'}))
    await screen.findByRole('button',{name:'Retry remaining rows'})
    expect(create).not.toHaveBeenCalled()
  })
})
