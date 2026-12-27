import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../types'
import { TransactionRow } from '../components/TransactionRow'
import { TransactionsPage } from './TransactionsPage'

const transactions: Transaction[] = [
  {
    id: 'expense', kind: 'debit', amountPaise: 50000, personalSharePaise: 50000,
    merchant: 'Groceries', category: 'Groceries', account: 'ICICI Bank',
    occurredAt: '2026-08-05', memberSplits: [], status: 'confirmed'
  },
  {
    id: 'transfer', kind: 'transfer', amountPaise: 2500000, personalSharePaise: 2500000,
    merchant: 'Self transfer', category: 'Transfer', account: 'ICICI Bank',
    destinationAccount: 'HDFC UPI', occurredAt: '2026-08-05', memberSplits: [],
    status: 'confirmed'
  },
  {
    id: 'card', kind: 'debit', amountPaise: 90000, personalSharePaise: 90000,
    merchant: 'Dinner', category: 'Food & dining', account: 'HDFC Card',
    occurredAt: '2026-08-04', memberSplits: [], status: 'confirmed'
  }
]

describe('TransactionsPage', () => {
  afterEach(cleanup)

  it('groups by the transaction day in India, newest first, without sorting rows by entry time or merchant', () => {
    const entries = [
      { ...transactions[0], occurredAt: '2026-12-31T18:29:59Z', recordedAt: '2027-01-02T13:00:00Z' },
      { ...transactions[1], occurredAt: '2026-12-31T18:30:00Z' },
      { ...transactions[2], occurredAt: '2027-01-01' }
    ]
    render(<TransactionsPage transactions={entries} demoMode={false} />)
    expect(screen.getAllByRole('heading', {level: 2}).map(node => node.textContent)).toEqual(['Fri, 1 Jan 2027', 'Thu, 31 Dec 2026'])
    const newDay = screen.getByRole('list', {name: 'Fri, 1 Jan 2027'})
    expect(within(newDay).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([
      'View Self transfer transaction details', 'View Dinner transaction details'
    ])
    expect(screen.getByText('2 shown')).toBeInTheDocument()
    expect(screen.queryByText('1 Jan')).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', {name: 'Thu, 31 Dec 2026'})).getByText('Groceries')).toBeInTheDocument()
  })

  it('keeps the date on standalone rows outside the grouped activity list', () => {
    render(<TransactionRow transaction={transactions[0]} compact />)
    expect(screen.getByText('5 Aug')).toBeInTheDocument()
  })

  it('keeps the chosen day while loading older pages and merges same-day entries into the existing group', async () => {
    const user = userEvent.setup()
    const onLoadMore = vi.fn().mockResolvedValue(undefined)
    const props = { demoMode: false, onLoadMore }
    const { rerender } = render(<TransactionsPage {...props} hasMore transactions={[transactions[0]]} />)
    fireEvent.change(screen.getByLabelText('Filter by transaction date in India'), {target: {value: '2026-08-04'}})
    expect(screen.getByText('No matches in the activity shown')).toBeInTheDocument()
    await user.click(screen.getByRole('button', {name: 'Load older activity'}))
    expect(onLoadMore).toHaveBeenCalledOnce()
    rerender(<TransactionsPage {...props} hasMore transactions={transactions} />)
    expect(screen.getAllByRole('heading', {level: 2})).toHaveLength(1)
    expect(screen.getByText('1 shown')).toBeInTheDocument()
    expect(screen.getByText(/Older activity is available/)).toBeInTheDocument()
    const extra = { ...transactions[2], id: 'next-page', merchant: 'After dinner' }
    rerender(<TransactionsPage {...props} transactions={[...transactions, extra]} />)
    const list = screen.getByRole('list', {name: 'Tue, 4 Aug 2026'})
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('2 shown')).toBeInTheDocument()
    expect(screen.queryByRole('button', {name: 'Load older activity'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', {name: 'Clear date filter'}))
    expect(screen.getAllByRole('heading', {level: 2})).toHaveLength(2)
    await user.click(within(list).getByRole('button', {name: /View Dinner/}))
    expect(screen.getByRole('dialog', {name: /transaction details/i})).toBeInTheDocument()
  })

  it('includes both sides of a transfer when filtering by account', async () => {
    const user = userEvent.setup()
    render(<TransactionsPage transactions={transactions} demoMode={false} />)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by account' }), 'HDFC UPI')

    expect(screen.getByText('Self transfer')).toBeInTheDocument()
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument()
    expect(screen.getByText('1 transaction')).toBeInTheDocument()
    expect(screen.getByText('1 shown')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', {level: 2})).toHaveLength(1)
  })

  it('searches destination account names', async () => {
    const user = userEvent.setup()
    render(<TransactionsPage transactions={transactions} demoMode={false} />)

    await user.type(screen.getByLabelText('Search transactions'), 'HDFC UPI')

    expect(screen.getByText('Self transfer')).toBeInTheDocument()
    expect(screen.queryByText('Dinner')).not.toBeInTheDocument()
  })

  it('debounces database search so older matching notes are discoverable', async () => {
    const user = userEvent.setup()
    const older = {
      ...transactions[0],
      id: 'older-note',
      merchant: 'Zomato',
      note: 'Team dinner',
      occurredAt: '2024-01-01'
    }
    const onSearch = vi.fn().mockResolvedValue([older])
    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        onSearch={onSearch}
      />
    )

    await user.type(screen.getByLabelText('Search transactions'), 'team dinner')

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('team dinner'))
    expect(await screen.findByText('Zomato')).toBeInTheDocument()
    expect(screen.getByText('1 transaction')).toBeInTheDocument()
  })

  it('loads older activity through the stable cursor path', async () => {
    const user = userEvent.setup()
    const onLoadMore = vi.fn().mockResolvedValue(undefined)
    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        hasMore
        onLoadMore={onLoadMore}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Load older activity' }))

    await waitFor(() => expect(onLoadMore).toHaveBeenCalledTimes(1))
  })

  it('keeps search limits and the shown subtotal visible after account and kind filters', async () => {
    const user = userEvent.setup()
    const matches = Array.from({length:200}, (_,i) => ({...transactions[0], id:`entry-${i}`,
      merchant:`Matching shop ${i}`, account:i===0?'Small bank':'Other bank'}))
    render(<TransactionsPage transactions={[]} demoMode={false} onSearch={vi.fn().mockResolvedValue(matches)} />)
    await user.type(screen.getByRole('searchbox'), 'matching')
    const warning = /first 200 search results/i
    expect(await screen.findByText(warning)).toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox',{name:'Filter by account'}), 'Small bank')
    expect(screen.getByText('1 transaction')).toBeInTheDocument()
    expect(screen.getByText(warning)).toHaveTextContent(/specific search/i)
    expect(screen.getByText(/Net of shown entries/)).toHaveTextContent('−₹500')
    fireEvent.change(screen.getByLabelText('Filter by transaction date in India'), {target: {value: '2025-01-01'}})
    expect(screen.getByText('No matches within these 200 results')).toBeInTheDocument()
    expect(screen.getByText(warning)).toBeInTheDocument()
    expect(screen.queryByRole('heading', {level: 2})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', {name: 'Clear date filter'}))
    await user.click(screen.getByRole('button',{name:/^income$/i}))
    expect(screen.getByText('No matches within these 200 results')).toBeInTheDocument()
    expect(screen.getByText(warning)).toBeInTheDocument()
    expect(screen.queryByText('No matching transactions')).not.toBeInTheDocument()
  })

  it('explains that the current list is partial until older pages have been loaded', () => {
    const {rerender} = render(<TransactionsPage transactions={transactions} demoMode={false} hasMore />)
    expect(screen.getByText(/Older activity is available/)).toBeInTheDocument()
    rerender(<TransactionsPage transactions={transactions} demoMode={false} hasMore={false} />)
    expect(screen.queryByText(/Older activity is available/)).not.toBeInTheDocument()
  })

  it('fetches and opens an evidence transaction outside the loaded page', async () => {
    const user = userEvent.setup()
    const older = {
      ...transactions[0],
      id: 'older-evidence',
      merchant: 'Older Zomato order',
      occurredAt: '2025-01-01'
    }
    const onFetchById = vi.fn().mockResolvedValue(older)

    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        selectedTransactionId="older-evidence"
        onFetchById={onFetchById}
      />
    )

    expect(await screen.findByRole('dialog', { name: /transaction details/i })).toBeInTheDocument()
    expect(screen.getByText('Older Zomato order')).toBeInTheDocument()
    expect(onFetchById).toHaveBeenCalledWith('older-evidence')
    await user.click(screen.getByRole('button', { name: /close transaction details/i }))
    expect(screen.queryByRole('dialog', { name: /transaction details/i })).not.toBeInTheDocument()
  })

  it('offers an explicit retry when an evidence transaction cannot be loaded', async () => {
    const older = { ...transactions[0], id: 'older-evidence', merchant: 'Recovered entry' }
    const onFetchById = vi.fn()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(older)
    const user = userEvent.setup()

    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        selectedTransactionId="older-evidence"
        onFetchById={onFetchById}
      />
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this ledger entry')
    await user.click(screen.getByRole('button', { name: 'Try loading entry again' }))
    expect(await screen.findByText('Recovered entry')).toBeInTheDocument()
    expect(onFetchById).toHaveBeenCalledTimes(2)
  })

  it('opens a saved transaction and submits an explicit correction', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        selectedTransactionId="expense"
        onUpdate={onUpdate}
        onVoid={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: /transaction details/i })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByText('ICICI Bank')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /edit transaction/i }))
    await user.clear(screen.getByLabelText('Amount in rupees'))
    await user.type(screen.getByLabelText('Amount in rupees'), '625')
    await user.type(screen.getByLabelText('Why are you correcting this?'), 'Wrong amount')
    await user.click(screen.getByRole('button', { name: /save correction/i }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(onUpdate.mock.calls[0]?.[0]).toBe('expense')
    expect(onUpdate.mock.calls[0]?.[1]).toMatchObject({ amountPaise: 62500 })
    expect(onUpdate.mock.calls[0]?.[2]).toBe('Wrong amount')
  })

  it('requires a reason before removing a transaction from totals', async () => {
    const user = userEvent.setup()
    const onVoid = vi.fn().mockResolvedValue(undefined)
    render(
      <TransactionsPage
        transactions={transactions}
        demoMode={false}
        selectedTransactionId="card"
        onUpdate={vi.fn()}
        onVoid={onVoid}
      />
    )

    await user.click(screen.getByRole('button', { name: /remove from totals/i }))
    const remove = screen.getByRole('button', { name: /confirm removal/i })
    expect(remove).toBeDisabled()
    await user.type(screen.getByLabelText('Why are you removing this?'), 'Duplicate entry')
    await user.click(remove)

    await waitFor(() => expect(onVoid).toHaveBeenCalledWith('card', 'Duplicate entry'))
  })

  it('shows a repayment as read-only ledger history rather than editable spending', () => {
    const settlement = {
      id: 'settlement', kind: 'settlement', movementDirection: 'in',
      amountPaise: 4_000, personalSharePaise: 0, merchant: 'Repayment from Harmi',
      category: 'Shared repayment', account: 'ICICI Bank', occurredAt: '2026-08-10',
      memberSplits: [], status: 'confirmed'
    } as unknown as Transaction
    render(
      <TransactionsPage
        transactions={[settlement]}
        demoMode={false}
        selectedTransactionId="settlement"
        onUpdate={vi.fn()}
        onVoid={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: /transaction details/i })
    expect(within(dialog).getAllByText('Shared repayment')).toHaveLength(2)
    expect(within(dialog).queryByRole('button', { name: /edit transaction/i })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /remove from totals/i })).not.toBeInTheDocument()
  })
})
