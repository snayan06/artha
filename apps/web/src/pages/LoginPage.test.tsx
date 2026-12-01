import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './LoginPage'


describe('LoginPage', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
  })

  it('keeps magic link as the default and offers password sign in', async () => {
    const user = userEvent.setup()
    render(<LoginPage onSendLink={vi.fn()} onPasswordSignIn={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Use a password instead' }))

    expect(screen.getByLabelText('Email address')).toBeVisible()
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByRole('button', { name: 'Sign in with password' })).toBeVisible()
  })

  it('submits password sign in with Enter and never prints the password', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockResolvedValue(undefined)
    render(<LoginPage onSendLink={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)

    await user.click(screen.getByRole('button', { name: 'Use a password instead' }))
    await user.type(screen.getByLabelText('Email address'), 'test@artha.com')
    await user.type(screen.getByLabelText('Password'), 'secret-value{Enter}')

    expect(onPasswordSignIn).toHaveBeenCalledWith('test@artha.com', 'secret-value')
    expect(document.body).not.toHaveTextContent('secret-value')
  })

  it('shows a generic password error without exposing provider details', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockRejectedValue(new Error('Email or password did not match. Please try again.'))
    render(<LoginPage onSendLink={vi.fn()} onPasswordSignIn={onPasswordSignIn} />)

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
    const onSendLink = vi.fn()
    render(<LoginPage onSendLink={onSendLink} onPasswordSignIn={onPasswordSignIn} />)
    expect(screen.getByRole('heading', { name: 'Sign in to Artha' })).toBeVisible()
    expect(screen.getByText(/open your saved accounts, cards and transactions/i)).toBeVisible()
    expect(document.body).not.toHaveTextContent(/test ledger|practice|demo ledger/i)
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveAttribute('autocomplete', 'username')
    await user.type(screen.getByLabelText('Username'), '  ARTHA-Test  ')
    await user.type(screen.getByLabelText('Password'), 'fixture-secret{Enter}')
    expect(onPasswordSignIn).toHaveBeenCalledExactlyOnceWith('artha-personal-test-01@example.invalid', 'fixture-secret')
    expect(onSendLink).not.toHaveBeenCalled()
    expect(document.body).not.toHaveTextContent('example.invalid')
    expect(document.body).not.toHaveTextContent('fixture-secret')
  })

  it('refuses other usernames without creating accounts and never reveals provider identity details', async () => {
    const user = userEvent.setup()
    const onPasswordSignIn = vi.fn().mockRejectedValue(new Error('internal account: private@host.invalid'))
    const onSendLink = vi.fn()
    render(<LoginPage onSendLink={onSendLink} onPasswordSignIn={onPasswordSignIn} />)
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
    expect(onSendLink).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Use an email link instead' }))
    expect(screen.getByLabelText('Email address')).toHaveValue('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
