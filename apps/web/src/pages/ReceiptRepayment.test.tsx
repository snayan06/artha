import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,describe,it,expect,vi} from 'vitest'
import {ReceiptRepayment} from './ReceiptRepayment'
import {RouterProvider} from '../lib/router'
import {indiaDate} from '../lib/moneyChat'
import type {ReceiptRepayment as Info} from '../lib/screenshotPreview'
import type {CaptureAccount} from '../types'
const accounts:CaptureAccount[]=[{id:'b',name:'Juniper Bank',kind:'bank'},{id:'c',name:'Cobalt Card',kind:'credit_card'},{id:'w',name:'Pocket',kind:'wallet'}]
const receipt:Info={amountPaise:99550,cardIssuer:'Cobalt',funding:'multiple',fundingSources:['UPI','wallet'],printedDay:9,printedMonth:5}
const mount=(info=receipt,caption='Juniper paid',date='',choices=accounts,prepare=vi.fn().mockResolvedValue(undefined))=>{
  const done=vi.fn();render(<RouterProvider><ReceiptRepayment info={info} accounts={choices} caption={caption} date={date} prepare={prepare} done={done}/></RouterProvider>);return {prepare,done}
}
const field=(n:string)=>screen.getByRole('combobox',{name:n})
const button=(n:string)=>screen.getByRole('button',{name:n})
afterEach(cleanup)
describe('prepare a credit card repayment',()=>{
  it('keeps known bank and card, asks only for the missing year and split, and allows one-click bank-only funding',async()=>{
    const {prepare}=mount()
    expect(field('Bank you paid from')).toHaveValue('b');expect(field('Card you paid off')).toHaveValue('c')
    expect(screen.getByLabelText(/Which year was 9 May/)).toHaveValue('')
    expect(button('Prepare transfer draft')).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Which year/),{target:{value:'2025'}})
    expect(button('Prepare transfer draft')).toBeDisabled()
    await userEvent.click(button('All from bank'));await userEvent.click(button('Prepare transfer draft'))
    expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.any(String),[expect.objectContaining({kind:'transfer',amountPaise:99550,sourceAccountId:'b',destinationAccountId:'c',occurredAt:'2025-05-09'})])
  })
  it('does not guess the source, refuses excess and fractional paise, then uses exact complementary funding amounts',async()=>{
    const {prepare}=mount(receipt,'Paid from my bank','2025-05-09')
    expect(field('Bank you paid from')).toHaveValue('')
    const portion=screen.getByLabelText(/How much came/);fireEvent.change(portion,{target:{value:'1000'}})
    expect(screen.getByRole('alert')).toBeVisible();expect(button('Prepare transfer draft')).toBeDisabled()
    fireEvent.change(portion,{target:{value:'3.001'}});expect(screen.getByRole('alert')).toBeVisible()
    fireEvent.change(portion,{target:{value:'3.01'}})
    expect(button('Prepare two transfer drafts')).toBeDisabled()
    await userEvent.selectOptions(field('Bank you paid from'),'b');await userEvent.selectOptions(field('Wallet you paid from'),'w')
    await userEvent.click(button('Prepare two transfer drafts'))
    expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.any(String),[
      expect.objectContaining({kind:'transfer',sourceAccountId:'b',destinationAccountId:'c',amountPaise:99249}),
      expect.objectContaining({kind:'transfer',sourceAccountId:'w',destinationAccountId:'c',amountPaise:301})])
  })
  it('accepts wallet-only without inventing a bank and reuses identical draft IDs after interrupted preparation',async()=>{
    const prepare=vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(undefined)
    const {done}=mount(receipt,'','2025-05-09',accounts,prepare)
    fireEvent.change(screen.getByLabelText(/How much came/),{target:{value:'995.50'}})
    expect(screen.queryByRole('combobox',{name:'Bank you paid from'})).toBeNull()
    await userEvent.selectOptions(field('Wallet you paid from'),'w');await userEvent.click(button('Prepare transfer draft'))
    expect(done).not.toHaveBeenCalled();await userEvent.click(await screen.findByRole('button',{name:'Retry preparing drafts'}))
    expect(prepare.mock.calls[0]).toEqual(prepare.mock.calls[1]);expect(prepare.mock.calls[1][1]).toHaveLength(1);expect(done).toHaveBeenCalledOnce()
  })
  it('never maps wallet funds to a bank when the user has no tracked wallet',async()=>{
    const {prepare}=mount(receipt,'Juniper paid','2025-05-09',accounts.slice(0,2))
    fireEvent.change(screen.getByLabelText(/How much came/),{target:{value:'1'}})
    expect(screen.getByText(/No wallet is set up/)).toBeVisible();expect(button('Prepare two transfer drafts')).toBeDisabled();expect(prepare).not.toHaveBeenCalled()
  })
  it('prefills an evidenced wallet amount but still requires the actual wallet and a review',()=>{
    const {prepare}=mount({...receipt,walletPaise:1234},'Juniper paid','2025-05-09')
    expect(screen.getByLabelText(/How much came/)).toHaveValue('12.34')
    expect(field('Wallet you paid from')).toHaveValue('');expect(button('Prepare two transfer drafts')).toBeDisabled();expect(prepare).not.toHaveBeenCalled()
  })
  it('does not assign the remainder after a wallet to one bank when two distinct sources are printed',()=>{
    const {prepare}=mount({...receipt,fundingSources:['wallet','UPI','debit card']})
    expect(screen.getByText(/amount from each source/)).toBeVisible();expect(screen.queryByRole('combobox')).toBeNull();expect(prepare).not.toHaveBeenCalled()
  })
  it('permits only cash accounts on a cash receipt, even when the message names a bank',()=>{
    mount({...receipt,funding:'single',fundingSources:['cash']},'Juniper paid','2025-05-09',[...accounts,{id:'cash',name:'Purse',kind:'cash'}])
    const source=field('Paid from')
    expect(source).toHaveValue('');expect(source).toHaveTextContent('Purse');expect(source).not.toHaveTextContent('Juniper');expect(source).not.toHaveTextContent('Pocket')
  })
  it('does not allow an unsupported source to be replaced with a bank or wallet',()=>{
    mount({...receipt,funding:'single',fundingSources:['other']})
    expect(screen.getByText(/isn’t a supported bank/)).toBeVisible();expect(screen.queryByRole('combobox')).toBeNull()
  })
  it('offers the most recent valid year as a tap, but never assumes it on the user’s behalf',async()=>{
    const today=indiaDate(),candidate=String(Number(today.slice(0,4))-(today.slice(5)<'05-09'?1:0))
    mount();const year=screen.getByLabelText(/Which year/)
    expect(year).toHaveValue('');await userEvent.click(button('All from bank'));expect(button('Prepare transfer draft')).toBeDisabled()
    await userEvent.click(button(candidate));expect(year).toHaveValue(candidate);expect(button('Prepare transfer draft')).toBeEnabled()
  })
})
