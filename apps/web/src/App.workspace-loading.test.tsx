import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { RouterProvider } from './lib/router'
import type { CaptureContext, Transaction } from './types'

const mock = vi.hoisted(() => ({
  owner: 'owner-a',
  isOnboardingComplete: vi.fn(), setupOnboarding: vi.fn(), getUserProfile: vi.fn(), getCaptureContext: vi.fn(),
  getDashboard: vi.fn(), getTransactions: vi.fn()
}))
vi.mock('./lib/auth', () => ({
  isDemoMode: () => false,
  useAuth: () => ({ status: 'authenticated', user: { id: mock.owner }, signOut: vi.fn() })
}))
vi.mock('./lib/api', async original => ({ ...await original<typeof import('./lib/api')>(), ...mock }))
vi.mock('./pages/MoneyChatPage', () => ({
  MoneyChatPage: ({ dashboard, ownerId, context, onConfirmed }: { dashboard?: boolean; ownerId: string; context: CaptureContext; onConfirmed: () => void }) =>
    <section><h1>{dashboard ? 'Verified money dashboard' : 'Verified money chat'}</h1>
      <p>{ownerId}: {context.accounts.map(a => a.name).join(', ')}</p>
      <button onClick={onConfirmed}>Notify confirmed purchase</button></section>
}))
vi.mock('./pages/TransactionsPage', () => ({
  TransactionsPage: ({ transactions }: { transactions: Transaction[] }) =>
    <section><h1>Loaded activity</h1><p>{transactions.map(t => t.merchant).join(', ')}</p></section>
}))
vi.mock('./pages/SharedPage', () => ({
  SharedPage: ({ sharedBalancePaise }: { sharedBalancePaise: number }) => <h1>Shared balance {sharedBalancePaise}</h1>
}))
vi.mock('./pages/SettingsPage', () => ({ SettingsPage: () => <h1>Settings</h1> }))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function visit(path: string) {
  act(() => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}
function app() { return <RouterProvider><App /></RouterProvider> }
const context = (name: string) => ({ accounts: [{ id: 'bank', kind: 'bank' as const, name }], categories: [] })

describe('signed-in route loading', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mock.owner = 'owner-a'
    mock.isOnboardingComplete.mockResolvedValue(true)
    mock.getUserProfile.mockResolvedValue({ displayName: 'Owner', householdName: 'Household', members: [], isDemo: false })
    mock.getCaptureContext.mockResolvedValue(context('First bank'))
    mock.getDashboard.mockResolvedValue({ data: { sharedBalancePaise: 123 } })
    mock.getTransactions.mockResolvedValue({ data: [{ merchant: 'Verified entry' }], nextCursor: null })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('opens a verified returning owner even when the profile cache is full', async () => {
    window.history.replaceState(null, '', '/money')
    const cache = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
    render(app())
    expect(await screen.findByText('owner-a: First bank')).toBeInTheDocument()
    expect(cache).toHaveBeenCalledWith('artha.profile.owner-a', expect.any(String))
    expect(mock.getUserProfile).toHaveBeenCalledTimes(1)
    expect(mock.getCaptureContext).toHaveBeenCalledTimes(1)
    expect(mock.setupOnboarding).not.toHaveBeenCalled()
  })

  it('renders the signed-in shell and lets the owner change theme with browser storage denied', async () => {
    window.history.replaceState(null, '', '/money')
    const deny = () => { throw new DOMException('Disabled', 'SecurityError') }
    vi.spyOn(localStorage, 'getItem').mockImplementation(deny)
    vi.spyOn(localStorage, 'setItem').mockImplementation(deny)
    render(app())
    expect(await screen.findByText('owner-a: First bank')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Open settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Theme: System. Change theme' }))
    expect(screen.getByRole('button', { name: 'Theme: Light. Change theme' })).toBeInTheDocument()
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('opens the server-created ledger without asking the owner to repeat setup when caching fails', async () => {
    window.history.replaceState(null, '', '/money')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('Disabled', 'SecurityError') })
    mock.isOnboardingComplete.mockResolvedValue(false)
    mock.setupOnboarding.mockResolvedValue([])
    render(app())
    fireEvent.change(await screen.findByLabelText('Money account 1 name'), { target: { value: 'First bank' } })
    fireEvent.change(screen.getByLabelText('Money account 1 current balance'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review setup' }))
    expect(mock.setupOnboarding).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save setup and open Artha' }))
    expect(await screen.findByText('owner-a: First bank')).toBeInTheDocument()
    expect(mock.setupOnboarding).toHaveBeenCalledTimes(1)
    expect(mock.getCaptureContext).toHaveBeenCalledTimes(1)
  })

  it.each([['/money', 'chat'], ['/money/dashboard', 'dashboard']])('opens %s with verified context and no legacy reports', async (path, page) => {
    window.history.replaceState(null, '', path)
    const profile = deferred<unknown>()
    mock.getUserProfile.mockReturnValue(profile.promise)
    mock.getDashboard.mockRejectedValue(new Error('Unavailable'))
    mock.getTransactions.mockRejectedValue(new Error('Unavailable'))
    render(app())
    await waitFor(() => expect(mock.getUserProfile).toHaveBeenCalledTimes(1))
    expect(mock.getCaptureContext).not.toHaveBeenCalled()
    expect(screen.queryByRole('heading', { name: /Verified money/ })).not.toBeInTheDocument()
    await act(async () => profile.resolve({ displayName: 'Owner', householdName: 'Household', members: [], isDemo: false }))
    expect(await screen.findByRole('heading', { name: 'Verified money ' + page })).toBeInTheDocument()
    expect(screen.getByText('owner-a: First bank')).toBeInTheDocument()
    expect(mock.getDashboard).not.toHaveBeenCalled()
    expect(mock.getTransactions).not.toHaveBeenCalled()
  })

  it('does not open either money page when capture context cannot be verified', async () => {
    window.history.replaceState(null, '', '/money')
    mock.getCaptureContext.mockRejectedValue(new Error('Unavailable'))
    render(app())
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    visit('/money/dashboard')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Verified money/ })).not.toBeInTheDocument()
    expect(mock.getDashboard).not.toHaveBeenCalled()
    expect(mock.getTransactions).not.toHaveBeenCalled()
  })

  it('loads and reuses activity, and isolates a failed shared summary from both money routes', async () => {
    window.history.replaceState(null, '', '/transactions')
    render(app())
    expect(await screen.findByText('Verified entry')).toBeInTheDocument()
    expect(mock.getDashboard).not.toHaveBeenCalled()
    const summary = deferred<unknown>()
    mock.getDashboard.mockReturnValueOnce(summary.promise)
    visit('/shared')
    expect(screen.queryByRole('heading', { name: /Shared balance/ })).not.toBeInTheDocument()
    await waitFor(() => expect(mock.getDashboard).toHaveBeenCalledTimes(1))
    visit('/money')
    expect(await screen.findByRole('heading', { name: 'Verified money chat' })).toBeInTheDocument()
    await act(async () => summary.reject(new Error('Unavailable')))
    visit('/money/dashboard')
    expect(screen.getByRole('heading', { name: 'Verified money dashboard' })).toBeInTheDocument()
    visit('/shared')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Shared balance 123' })).toBeInTheDocument()
    visit('/transactions')
    expect(screen.getByText('Verified entry')).toBeInTheDocument()
    expect(mock.getCaptureContext).toHaveBeenCalledTimes(1)
    expect(mock.getTransactions).toHaveBeenCalledTimes(1)
    expect(mock.getDashboard).toHaveBeenCalledTimes(2)
  })

  it('does not publish an old activity read after money chat confirms a purchase', async () => {
    window.history.replaceState(null, '', '/transactions')
    const older = deferred<unknown>()
    mock.getTransactions.mockReturnValueOnce(older.promise)
    render(app())
    await waitFor(() => expect(mock.getTransactions).toHaveBeenCalledTimes(1))
    visit('/money')
    fireEvent.click(await screen.findByRole('button', { name: 'Notify confirmed purchase' }))
    expect(mock.getTransactions).toHaveBeenCalledTimes(1)
    visit('/transactions')
    expect(await screen.findByText('Verified entry')).toBeInTheDocument()
    await act(async () => older.resolve({ data: [{ merchant: 'Stale entry' }] }))
    expect(screen.queryByText('Stale entry')).not.toBeInTheDocument()
    expect(screen.getByText('Verified entry')).toBeInTheDocument()
    expect(mock.getCaptureContext).toHaveBeenCalledTimes(1)
    expect(mock.getTransactions).toHaveBeenCalledTimes(2)
  })

  it('never carries a late context response across owners', async () => {
    window.history.replaceState(null, '', '/money')
    const first = deferred<CaptureContext>()
    mock.getCaptureContext.mockReturnValueOnce(first.promise).mockResolvedValueOnce(context('Second bank'))
    const view = render(app())
    await waitFor(() => expect(mock.getCaptureContext).toHaveBeenCalledTimes(1))
    mock.owner = 'owner-b'
    view.rerender(app())
    expect(await screen.findByText('owner-b: Second bank')).toBeInTheDocument()
    await act(async () => first.resolve(context('First bank')))
    expect(screen.queryByText(/First bank/)).not.toBeInTheDocument()
    expect(screen.getByText('owner-b: Second bank')).toBeInTheDocument()
    expect(mock.isOnboardingComplete).toHaveBeenCalledTimes(2)
    expect(mock.getUserProfile).toHaveBeenCalledTimes(2)
  })
})
