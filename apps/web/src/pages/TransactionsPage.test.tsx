import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CaptureCategory, Transaction } from '../types'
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

describe('TransactionsPage account activity filter', () => {
  afterEach(cleanup)

  const hotel: Transaction = {...transactions[0],id:'guesthouse',merchant:'Alder hotel room',category:'Other'}
  const other: CaptureCategory = {id:'other',name:'Other',kind:'expense'}
  const travel: CaptureCategory = {id:'travel',name:'Travel',kind:'expense'}
  const salary: CaptureCategory = {id:'salary',name:'Salary',kind:'income'}

  it('opens an existing expense suggestion for review without writing, allows cancel and saves only the chosen category',async()=>{
    const user=userEvent.setup(), change=vi.fn().mockResolvedValue(undefined), fullEdit=vi.fn()
    render(<TransactionsPage transactions={[hotel]} demoMode={false} categories={[other,travel,salary]} onChangeExpenseCategory={change} onUpdate={fullEdit}/>)
    expect(screen.getByText('Other')).toBeVisible()
    const trigger=screen.getByRole('button',{name:'Suggested: Travel'})
    expect(trigger.closest('button button')).toBeNull()
    await user.click(trigger)
    const select=screen.getByRole('combobox',{name:'Category'})
    expect(select).toHaveValue('Travel')
    expect(within(select).queryByRole('option',{name:'Salary'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Close'}))
    expect(change).not.toHaveBeenCalled()
    await user.click(trigger)
    await user.click(screen.getByRole('button',{name:'Save category'}))
    expect(change).toHaveBeenCalledExactlyOnceWith(hotel,travel)
    expect(fullEdit).not.toHaveBeenCalled()
    expect(screen.queryByRole('combobox',{name:'Category'})).not.toBeInTheDocument()
  })

  it('can explicitly create a missing suggestion before applying it to the expense',async()=>{
    const user=userEvent.setup(), create=vi.fn().mockResolvedValue(travel), change=vi.fn().mockResolvedValue(undefined)
    render(<TransactionsPage transactions={[hotel]} demoMode={false} categories={[other]} onCreateCategory={create} onChangeExpenseCategory={change}/>)
    await user.click(screen.getByRole('button',{name:'Suggested: Travel'}))
    expect(screen.getByRole('button',{name:'Save category'})).toBeDisabled()
    await user.click(screen.getByRole('button',{name:'Add Travel category'}))
    expect(create).toHaveBeenCalledExactlyOnceWith('Travel')
    expect(change).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button',{name:'Save category'}))
    expect(change).toHaveBeenCalledExactlyOnceWith(hotel,travel)
  })

  it('keeps the saved category and review choices on failure; never offers changes on transfers',async()=>{
    const user=userEvent.setup(), change=vi.fn().mockRejectedValue(new Error('offline'))
    render(<TransactionsPage transactions={[hotel,{...transactions[1],merchant:'Hotel transfer',category:'Other'}]} demoMode={false} categories={[other,travel]} onChangeExpenseCategory={change}/>)
    expect(screen.getAllByRole('button',{name:'Suggested: Travel'})).toHaveLength(1)
    await user.click(screen.getByRole('button',{name:'Suggested: Travel'}))
    await user.click(screen.getByRole('button',{name:'Save category'}))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t verify')
    expect(screen.getByRole('combobox',{name:'Category'})).toHaveValue('Travel')
    expect(screen.queryByText(/Category updated/)).not.toBeInTheDocument()
  })

  it('updates an older search-only receipt without changing its amount or needing a reload',async()=>{
    let saved=hotel
    const user=userEvent.setup(), search=vi.fn(async()=>[saved]), change=vi.fn(async(_row:Transaction,category:CaptureCategory)=>{saved={...saved,category:category.name}})
    render(<TransactionsPage transactions={[]} demoMode={false} categories={[other,travel]} onSearch={search} onChangeExpenseCategory={change}/>)
    await user.type(screen.getByRole('searchbox'),'Alder')
    await user.click(await screen.findByRole('button',{name:'Suggested: Travel'}))
    await user.click(screen.getByRole('button',{name:'Save category'}))
    expect(screen.getByRole('button',{name:'Change category for Alder hotel room: Travel'})).toBeVisible()
    await user.click(screen.getByRole('button',{name:'View Alder hotel room transaction details'}))
    const details=screen.getByRole('dialog')
    expect(within(details).getByText('Travel')).toBeVisible()
    expect(within(details).getAllByText('₹500').length).toBeGreaterThan(0)
  })

  it('includes both sides of a transfer when filtering by account', async () => {
    const user = userEvent.setup()
    render(<TransactionsPage transactions={transactions} demoMode={false} />)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by account' }), 'HDFC UPI')

    expect(screen.getByText('Self transfer')).toBeInTheDocument()
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument()
    expect(screen.getByText('1 transaction')).toBeInTheDocument()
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
