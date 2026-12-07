import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { setUsageAllowed, usageAllowed } from '../lib/productUsage'
import { UsagePrivacy } from './UsagePrivacy'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); setUsageAllowed(true); localStorage.clear() })
it('lets the person disable counts and remembers this on reopening', () => {
  setUsageAllowed(true)
  const {unmount} = render(<UsagePrivacy/>)
  fireEvent.click(screen.getByRole('checkbox',{name:/Share usage counts/}))
  expect(usageAllowed()).toBe(false)
  unmount(); render(<UsagePrivacy/>)
  expect(screen.getByRole('checkbox')).not.toBeChecked()
})
it('explains why a browser privacy setting locks the switch off', () => {
  vi.stubGlobal('navigator',{globalPrivacyControl:true})
  render(<UsagePrivacy/>)
  expect(screen.getByRole('checkbox')).toBeDisabled()
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  expect(screen.getByText(/privacy signal/)).toBeVisible()
})
