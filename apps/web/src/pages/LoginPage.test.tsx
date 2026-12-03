import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './LoginPage'


describe('LoginPage', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    window.history.replaceState(null, '', '/')
  })

  it('keeps email as the default and offers password sign in', async () => {
    const user = userEvent.setup()
    render(<LoginPage onSendCode={vi.fn()} onVerifyCode={vi.fn()} onPasswordSignIn={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Continue with email' })).toBeVisible()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Use a password instead' }))

    expect(screen.getByLabelText('Email address')).toBeVisible()
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByRole('button', { name: 'Sign in with password' })).toBeVisible()
  })

  it('submits password sign in with Enter and never prints the password', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockResolvedValue(undefined)
    render(<LoginPage onSendCode={vi.fn()} onVerifyCode={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)

    await user.click(screen.getByRole('button', { name: 'Use a password instead' }))
    await user.type(screen.getByLabelText('Email address'), 'test@artha.com')
    await user.type(screen.getByLabelText('Password'), 'secret-value{Enter}')

    expect(onPasswordSignIn).toHaveBeenCalledWith('test@artha.com', 'secret-value')
    expect(document.body).not.toHaveTextContent('secret-value')
  })

  it('accepts a pasted code with leading zeros and email autofill without a second email', async () => {
    const user = userEvent.setup()
    const send = vi.fn().mockResolvedValue(undefined), verify = vi.fn().mockResolvedValue(undefined)
    render(<LoginPage onSendCode={send} onVerifyCode={verify} onPasswordSignIn={vi.fn()} />)
    await user.type(screen.getByLabelText('Email address'), 'owner@example.com{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('Open the sign-in link in your newest email')
    expect(screen.queryByLabelText('Email code')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', {name: 'Verify code'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', {name: 'My email has a code instead'}))
    const input = await screen.findByLabelText('Email code')
    expect(input).toHaveFocus()
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(screen.getByRole('status')).toHaveTextContent('Enter the code from your newest email')
    await user.paste('00 123-456')
    await user.keyboard('{Enter}')
    expect(send).toHaveBeenCalledExactlyOnceWith('owner@example.com')
    expect(verify).toHaveBeenCalledExactlyOnceWith('owner@example.com', '00123456')
  })

  it('allows address correction and does not resend early after switching methods', async () => {
    vi.useFakeTimers()
    const send = vi.fn().mockResolvedValue(undefined), verify = vi.fn()
    render(<LoginPage onSendCode={send} onVerifyCode={verify} onPasswordSignIn={vi.fn()} />)
    async function click(name: string) { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
    function address(email: string) { fireEvent.change(screen.getByLabelText('Email address'), { target: { value: email } }) }
    address('first@example.com'); await click('Continue with email')
    expect(screen.getByRole('button', {name:'Resend in 60s'})).toBeDisabled()
    await click('Change email address')
    expect(screen.getByLabelText('Email address')).toHaveValue('first@example.com')
    address('corrected@example.com'); await click('Continue with email')
    await click('Use a password instead'); await click('Use email instead')
    await click('Continue with email')
    expect(send.mock.calls).toEqual([['first@example.com'],['corrected@example.com']])
    await act(async () => { vi.advanceTimersByTime(60_000) })
    await click('Resend email')
    expect(send.mock.calls.at(-1)).toEqual(['corrected@example.com'])
    expect(send).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', {name:'Resend in 60s'})).toBeDisabled()
    expect(verify).not.toHaveBeenCalled()
  })

  it('opens code entry directly when the deployment explicitly uses verified code emails', async () => {
    vi.stubEnv('VITE_AUTH_EMAIL_DELIVERY', 'code')
    const user = userEvent.setup()
    render(<LoginPage onSendCode={vi.fn()} onVerifyCode={vi.fn()} onPasswordSignIn={vi.fn()} />)
    await user.type(screen.getByLabelText('Email address'), 'owner@example.com{Enter}')
    expect(await screen.findByLabelText('Email code')).toHaveFocus()
  })

  it('can verify an already-issued code after reopening the app without requesting a new email', async () => {
    const user = userEvent.setup(), send = vi.fn(), verify = vi.fn().mockResolvedValue(undefined)
    render(<LoginPage onSendCode={send} onVerifyCode={verify} onPasswordSignIn={vi.fn()} />)
    await user.type(screen.getByLabelText('Email address'), 'owner@example.com')
    await user.click(screen.getByRole('button', {name:'I already have a code'}))
    await user.type(screen.getByLabelText('Email code'), '012345{Enter}')
    expect(verify).toHaveBeenCalledExactlyOnceWith('owner@example.com','012345')
    expect(send).not.toHaveBeenCalled()
  })

  it('shows a generic password error without exposing provider details', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockRejectedValue(new Error('Email or password did not match. Please try again.'))
    render(<LoginPage onSendCode={vi.fn()} onVerifyCode={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)

    await user.click(screen.getByRole('button', { name: 'Use a password instead' }))
    await user.type(screen.getByLabelText('Email address'), 'test@artha.com')
    await user.type(screen.getByLabelText('Password'), 'wrong-value')
    await user.click(screen.getByRole('button', { name: 'Sign in with password' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password did not match')
    expect(screen.getByRole('alert')).not.toHaveTextContent('wrong-value')
  })

  it.each(['username', 'test'])('opens ?login=%s on the same saved ledger through normal password auth', async (login) => {
    window.history.replaceState(null, '', `/money?login=${login}`)
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockResolvedValue(undefined)
    const onSendCode = vi.fn()
    render(<LoginPage onSendCode={onSendCode} onVerifyCode={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)
    expect(screen.getByRole('heading', { name: 'Sign in to Artha' })).toBeVisible()
    expect(screen.getByText(/open your saved accounts, cards and transactions/i)).toBeVisible()
    expect(document.body).not.toHaveTextContent(/test ledger|practice|demo ledger/i)
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveAttribute('autocomplete', 'username')
    await user.type(screen.getByLabelText('Username'), '  ARTHA-Test  ')
    await user.type(screen.getByLabelText('Password'), 'fixture-secret{Enter}')
    expect(onPasswordSignIn).toHaveBeenCalledExactlyOnceWith('artha-personal-test-01@example.invalid', 'fixture-secret')
    expect(onSendCode).not.toHaveBeenCalled()
    expect(document.body).not.toHaveTextContent('example.invalid')
    expect(document.body).not.toHaveTextContent('fixture-secret')
  })

  it('refuses other usernames without creating accounts and never reveals provider identity details', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockRejectedValue(new Error('internal account: private@host.invalid'))
    const onSendCode = vi.fn()
    render(<LoginPage onSendCode={onSendCode} onVerifyCode={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)
    await user.click(screen.getByRole('button', { name: 'Sign in with a username' }))
    await user.type(screen.getByLabelText('Username'), 'somebody-else')
    await user.type(screen.getByLabelText('Password'), 'fixture-secret{Enter}')
    expect(onPasswordSignIn).not.toHaveBeenCalled()
    const error = (await screen.findByRole('alert')).textContent
    expect(error).toContain('Username or password did not match')
    await user.clear(screen.getByLabelText('Username'))
    await user.type(screen.getByLabelText('Username'), 'artha-test')
    await user.type(screen.getByLabelText('Password'), 'fixture-secret{Enter}')
    expect((await screen.findByRole('alert')).textContent).toBe(error)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(onSendCode).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Use email instead' }))
    expect(screen.getByLabelText('Email address')).toHaveValue('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
