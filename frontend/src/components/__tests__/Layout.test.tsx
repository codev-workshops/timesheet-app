import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import Layout from '../Layout'
import { AuthContext, type AuthContextType } from '../../contexts/AuthContextValue'

const LocationProbe = () => {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

const renderLayout = (
  initialPath = '/dashboard',
  overrides: Partial<AuthContextType> = {},
) => {
  const auth: AuthContextType = {
    user: { email: 'jane@example.com', createdAt: '2024-01-01' },
    login: vi.fn(),
    logout: vi.fn(),
    isLoading: false,
    isAuthenticated: true,
    ...overrides,
  }

  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="*"
            element={
              <Layout>
                <p>Page content</p>
                <LocationProbe />
              </Layout>
            }
          />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )

  return auth
}

describe('Layout', () => {
  it('renders children and the signed-in user', () => {
    renderLayout()

    expect(screen.getByText('Page content')).toBeInTheDocument()
    expect(screen.getByText('jane@example.com')).toBeInTheDocument()
    expect(screen.getByText('J')).toBeInTheDocument()
  })

  it('shows the active page title in the app bar', () => {
    renderLayout('/clients')

    const appBar = screen.getByRole('banner')
    expect(within(appBar).getByText('Clients')).toBeInTheDocument()
  })

  it('falls back to the app name for unknown routes', () => {
    renderLayout('/unknown')

    const appBar = screen.getByRole('banner')
    expect(within(appBar).getByText('Time Tracker')).toBeInTheDocument()
  })

  it('renders without a user', () => {
    renderLayout('/dashboard', { user: null })

    expect(screen.queryByText('jane@example.com')).not.toBeInTheDocument()
  })

  it('navigates when a menu item is clicked', async () => {
    const user = userEvent.setup()
    renderLayout('/dashboard')

    await user.click(screen.getAllByText('Reports')[0])

    expect(screen.getByTestId('location')).toHaveTextContent('/reports')
  })

  it('calls logout when the logout button is clicked', async () => {
    const user = userEvent.setup()
    const auth = renderLayout()

    await user.click(screen.getByRole('button', { name: /logout/i }))

    expect(auth.logout).toHaveBeenCalledTimes(1)
  })

  it('toggles the mobile drawer', async () => {
    const user = userEvent.setup()
    renderLayout()

    await user.click(screen.getByRole('button', { name: /open drawer/i }))

    expect(screen.getAllByText('Dashboard').length).toBeGreaterThan(0)
  })
})
