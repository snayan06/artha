import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../lib/api'
import type { ManagedAccount } from '../types'
import { AccountManagementPanel } from './AccountManagementPanel'

const sample: ManagedAccount = {
  id: 'card-1', name: 'Cedar Card', kind: 'credit_card', currency: 'INR',
  openingBalancePaise: 0, currentBalancePaise: -58_050, creditLimitPaise: null,
  statementDay: null, paymentDueDay: null, isArchived: false
}

function open(accounts: ManagedAccount[]) {
  vi.spyOn(api, 'getManagedAccounts').mockResolvedValue(accounts)
  const save = vi.spyOn(api, 'reconcileAccountBalance').mockImplementation(async (id, input) => ({
    ...accounts.find(account => account.id === id)!, currentBalancePaise: input.actualBalancePaise
  }))
  render(<AccountManagementPanel/>)
  return save
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('statement balances', () => {
  it('translates a positive amount owed to card debt and dates the change in India', async () => {
    const save = open([sample])
    fireEvent.click(await screen.findByRole('button', {name:'Set actual balance for Cedar Card'}))
    const amount = screen.getByRole('spinbutton', {name:'Outstanding for Cedar Card'})
    expect(amount).toHaveValue(580.50)
    fireEvent.change(amount, {target:{value:'612.35'}})
    fireEvent.change(screen.getByLabelText('Balance date for Cedar Card'), {target:{value:'2026-07-01'}})
    fireEvent.click(screen.getByRole('button', {name:'Save balance'}))
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(sample.id, {
      actualBalancePaise:-61235, occurredAt:'2026-07-01T06:30:00.000Z', reason:'Statement reconciliation'
    }))
  })

  it('does not turn an untouched card credit into debt when adjusting an overdrawn bank', async () => {
    const bank = {...sample, id:'bank-1',name:'Cedar Bank',kind:'bank' as const,currentBalancePaise:-300}
    const save = open([{...sample,currentBalancePaise:10567}, bank])
    fireEvent.click(await screen.findByRole('button', {name:'Update all balances'}))
    expect(await screen.findByLabelText('Card credit for Cedar Card')).toHaveValue(105.67)
    expect(screen.getByLabelText('Balance type for Cedar Card')).toHaveValue('credit')
    expect(screen.getByLabelText('Balance for Cedar Bank')).toHaveValue(-3)
    fireEvent.change(screen.getByLabelText('Balance for Cedar Bank'), {target:{value:'-4.65'}})
    fireEvent.click(screen.getByRole('button', {name:'Review balance changes'}))
    fireEvent.click(screen.getByRole('button', {name:'Confirm 1 update'}))
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(bank.id, expect.objectContaining({actualBalancePaise:-465})))
  })

  it('only switches a debt to an overpayment when the owner selects credit', async () => {
    const save = open([sample])
    fireEvent.click(await screen.findByRole('button', {name:'Update all balances'}))
    fireEvent.change(await screen.findByLabelText('Balance type for Cedar Card'), {target:{value:'credit'}})
    fireEvent.change(screen.getByLabelText('Card credit for Cedar Card'), {target:{value:'12.56'}})
    fireEvent.click(screen.getByRole('button', {name:'Review balance changes'}))
    expect(screen.getByText('₹12.56 credit in your favor')).toBeVisible()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', {name:'Confirm 1 update'}))
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(sample.id, expect.objectContaining({actualBalancePaise:1256})))
  })
})
