import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../lib/router'
import { Shell } from './Shell'

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value })
}

const health = () => Response.json({ status: 'ok', version: 'v1-production' })
const fetchMock = vi.fn<typeof fetch>()
function openShell() {
  return render(<RouterProvider><Shell><input aria-label="Unsaved note" defaultValue="Keep my draft" /></Shell></RouterProvider>)
}

describe('Shell network status', () => {
  beforeEach(() => {
    setOnline(true)
    vi.stubEnv('VITE_API_URL', 'https://api.artha.test/')
    vi.stubGlobal('fetch', fetchMock.mockReset())
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    setOnline(true)
  })

  it('does not probe when online, even on focus, window restore or visibility changes', () => {
    openShell()
    fireEvent(window, new Event('focus'))
    fireEvent(window, new Event('pageshow'))
    fireEvent(document, new Event('visibilitychange'))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('keeps private supporting pages in the money workspace, with settings still available', () => {
    render(<RouterProvider><Shell privateNavigation><p>Supporting page</p></Shell></RouterProvider>)
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Go to Money chat' })).toHaveAttribute('href', '/money')
    expect(screen.getByRole('link', { name: 'Money chat' })).toHaveAttribute('href', '/money')
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/money/dashboard')
    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute('href', '/settings')
    const main = screen.getByRole('main')
    expect(screen.getByRole('link',{name:'Skip to Main Content'})).toHaveAttribute('href','#'+main.id)
    expect(main).toHaveAttribute('tabindex','-1')
  })

  it.each([['/money','Money chat'],['/money/dashboard','Dashboard'],['/transactions','Activity'],['/shared','Activity']])('keeps one primary navigation and marks the current area on %s',(path,label)=>{
    window.history.replaceState(null,'',path)
    render(<RouterProvider><Shell privateNavigation moneyWorkspace onSignOut={vi.fn()}><p>Ledger</p></Shell></RouterProvider>)
    expect(screen.getAllByRole('navigation')).toHaveLength(1)
    expect(screen.getByRole('link',{name:label})).toHaveAttribute('aria-current','page')
    expect(screen.getByRole('link',{name:'Activity'})).toHaveAttribute('href','/transactions')
    expect(screen.queryByRole('button',{name:'Sign out'})).toBeNull()
    window.history.replaceState(null,'','/')
  })

  it('clears a misleading offline hint after verifying the configured public Artha API, without credentials', async () => {
    setOnline(false)
    fetchMock.mockResolvedValue(health())
    openShell()
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://api.artha.test/health', {
      method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal)
    })
  })

  it.each([
    ['offline', () => Promise.reject(new TypeError('no connection'))],
    ['captive portal', () => Promise.resolve(new Response('<html>login</html>'))],
    ['unrelated service', () => Promise.resolve(Response.json({ status: 'ok' }))],
    ['unhealthy API', () => Promise.resolve(Response.json({ status: 'ok', version: 'v1-production' }, { status: 503 }))]
  ] as const)('keeps the warning for %s; retry verifies without clearing the draft', async (_, first) => {
    setOnline(false)
    fetchMock.mockImplementationOnce(first).mockResolvedValueOnce(health())
    openShell()
    await screen.findByText(/couldn’t verify your connection/)
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(screen.getByRole('textbox', { name: 'Unsaved note' })).toHaveValue('Keep my draft')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['focus', 'pageshow', 'visibilitychange'])('rechecks stale hints when returning via %s', async event => {
    setOnline(false)
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(health())
    openShell()
    await screen.findByText(/couldn’t verify your connection/)
    fireEvent(event === 'visibilitychange' ? document : window, new Event(event))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('deduplicates overlapping probes and ignores late results after the online event', async () => {
    setOnline(false)
    let settle!: (response: Response) => void
    fetchMock.mockImplementation(() => new Promise(resolve => { settle = resolve }))
    openShell()
    fireEvent(window, new Event('focus'))
    fireEvent(window, new Event('pageshow'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    setOnline(true)
    fireEvent(window, new Event('online'))
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await act(async () => settle(new Response('', { status: 503 })))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('re-enables manual checking after the timeout and ignores the timed-out response', async () => {
    vi.useFakeTimers()
    setOnline(false)
    let settle!: (response: Response) => void
    fetchMock.mockImplementation(() => new Promise(resolve => { settle = resolve }))
    openShell()
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeDisabled()
    act(() => { vi.advanceTimersByTime(4000) })
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled()
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await act(async () => settle(health()))
    expect(screen.getByRole('status')).toHaveTextContent('Reconnect before saving')
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not attempt a request to the web origin if no API is configured', () => {
    vi.stubEnv('VITE_API_URL', '')
    setOnline(false)
    openShell()
    expect(screen.getByRole('status')).toHaveTextContent('Reconnect before saving')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
