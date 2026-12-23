
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import BrandLogo from '../components/BrandLogo.jsx'
import api, { fetchCsrfToken, isCurrentSession } from '../api/axios'
import { exceedsPasswordByteLimit } from '../context/passwordPolicy.js'

export default function Register() {
  const navigate = useNavigate()
  const { setUser } = useAuth()
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [role, setRole] = useState('customer')

  function clearFeedback() {
    setError('')
    setMessage('')
  }

  function handleRoleChange(selectedRole) {
    setRole(selectedRole)
    clearFeedback()
  }

  async function handleSubmit(event) {
    event.preventDefault()

    if (loading) return

    const form = event.currentTarget
    clearFeedback()

    const { name, email, password, confirmPassword, terms } =
      event.currentTarget.elements

    if (!name.value.trim()) {
      setError('Enter your full name.')
      name.focus()
      return
    }

    if (!email.value.trim()) {
      setError('Enter your email address.')
      email.focus()
      return
    }

    if (!email.validity.valid) {
      setError('Enter a valid email address.')
      email.focus()
      return
    }

    if (!password.value) {
      setError('Enter a password.')
      password.focus()
      return
    }

    if (password.value.length < 8) {
      setError('Your password must contain at least 8 characters.')
      password.focus()
      return
    }

    if (exceedsPasswordByteLimit(password.value)) {
      setError('Your password must not exceed 72 bytes.')
      password.focus()
      return
    }

    if (!confirmPassword.value) {
      setError('Confirm your password.')
      confirmPassword.focus()
      return
    }

    if (password.value !== confirmPassword.value) {
      setError('Your passwords do not match. Check both password fields.')
      confirmPassword.focus()
      return
    }

    if (!terms.checked) {
      setError('Accept the Terms and Conditions to continue.')
      terms.focus()
      return
    }

    try {
      setLoading(true)

      const credentials = { email: email.value.trim(), password: password.value }
      const registrationCsrfToken = await fetchCsrfToken()

      // Send registration details and selected role
      const response = await api.post('/auth/register', {
        name: name.value.trim(),
        ...credentials,
        role,
      }, { _sessionCsrfToken: registrationCsrfToken })

      form.reset()
      if (role === 'customer') {
        // Registration creates a record. Only the login endpoint establishes a session.
        if (!isCurrentSession(response.config)) return
        try {
          const { data } = await api.post('/auth/login', credentials)
          if (data.user?.role !== 'customer' || !data.user.id || data.user.id !== response.data.user?.id) {
            throw new Error('Customer session mismatch')
          }
          setUser(data.user)
          navigate('/customer/dashboard', { replace: true })
        } catch {
          navigate('/login', {
            replace: true,
            state: { notice: 'Your account was created. Please sign in to continue.' },
          })
        }
        return
      }
      setRole('customer')
      setShowPassword(false)
      setShowConfirmPassword(false)
      setError('')
      setMessage(
        response.data.message || 'Your account has been created successfully!'
      )
    } catch (err) {
      setMessage('')

      if (err.response?.status === 409) {
        setError('An account with this email already exists.')
      } else if (err.response?.status === 429) {
        setError('Too many registration attempts. Please try again later.')
      } else if (err.response?.status === 403) {
        setError('Security verification failed. Please refresh and try again.')
      } else if (err.response?.status === 400) {
        const serverMessage = err.response.data?.message

        setError(
          typeof serverMessage === 'string'
            ? serverMessage
            : 'Please check your details and try again.'
        )
      } else if (err.response) {
        setError(
          err.response.data?.message || 'Registration failed. Please try again.'
        )
      } else {
        setError('Unable to connect to the server. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="relative isolate flex min-h-screen items-center justify-center overflow-hidden bg-[#08050c] px-4 py-10 text-white sm:py-14">
      <div className="pointer-events-none absolute -left-40 top-1/4 h-96 w-96 rounded-full bg-purple-700/20 blur-[130px]" />
      <div className="pointer-events-none absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-pink-600/15 blur-[130px]" />

      <div className="relative z-10 w-full max-w-lg">
        <a href="/" className="mb-8 flex justify-center rounded-lg" aria-label="SalonSathi home">
          <BrandLogo className="h-14 w-auto max-w-[220px] object-contain" />
        </a>

        <section className="rounded-3xl border border-pink-500/30 bg-gradient-to-br from-[#190d20]/95 to-[#0d0812]/95 p-6 shadow-2xl shadow-purple-950/40 backdrop-blur sm:p-9">
          <header className="mb-7 text-center">
            <span className="inline-flex rounded-full border border-pink-500/30 bg-pink-500/10 px-4 py-2 text-xs font-semibold tracking-[0.16em] text-pink-300">
              YOUR SALON, ONE PLATFORM
            </span>

            <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">
              Create your account
            </h1>

            <p className="mt-3 text-sm leading-6 text-gray-400">
              Set up your SalonSathi profile to get started.
            </p>
          </header>

          <form noValidate onSubmit={handleSubmit} onChange={clearFeedback} className="space-y-4">

            {/* Account Type Selection */}
            <div>
              <label className="mb-3 block text-sm font-medium text-gray-200">
                I want to register as
              </label>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  aria-pressed={role === 'customer'}
                  onClick={() => handleRoleChange('customer')}
                  className={`rounded-xl border p-4 text-left transition ${
                    role === 'customer'
                      ? 'border-pink-400 bg-pink-500/10 ring-2 ring-pink-400/20'
                      : 'border-white/10 bg-black/30 hover:border-pink-400/50'
                  }`}
                >
                  <span className="block text-2xl">👤</span>
                  <span className="mt-2 block text-sm font-semibold">
                    Customer
                  </span>
                  <span className="mt-1 block text-xs text-gray-400">
                    Book salon services
                  </span>
                  {role === 'customer' && (
                    <span className="mt-2 block text-xs font-medium text-pink-300">
                      Selected ✓
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  aria-pressed={role === 'salonOwner'}
                  onClick={() => handleRoleChange('salonOwner')}
                  className={`rounded-xl border p-4 text-left transition ${
                    role === 'salonOwner'
                      ? 'border-pink-400 bg-pink-500/10 ring-2 ring-pink-400/20'
                      : 'border-white/10 bg-black/30 hover:border-pink-400/50'
                  }`}
                >
                  <span className="block text-2xl">💇</span>
                  <span className="mt-2 block text-sm font-semibold">
                    Salon Owner
                  </span>
                  <span className="mt-1 block text-xs text-gray-400">
                    Manage your salon
                  </span>
                  {role === 'salonOwner' && (
                    <span className="mt-2 block text-xs font-medium text-pink-300">
                      Selected ✓
                    </span>
                  )}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="register-name" className="mb-2 block text-sm font-medium text-gray-200">
                Full name
              </label>
              <input
                id="register-name"
                name="name"
                type="text"
                autoComplete="name"
                placeholder="Enter your full name"
                required
                className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-base text-white outline-none transition placeholder:text-gray-500 focus:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/40"
              />
            </div>

            <div>
              <label htmlFor="register-email" className="mb-2 block text-sm font-medium text-gray-200">
                Email address
              </label>
              <input
                id="register-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck="false"
                placeholder="you@example.com"
                required
                className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-base text-white outline-none transition placeholder:text-gray-500 focus:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/40"
              />
            </div>

            <div>
              <label htmlFor="register-password" className="mb-2 block text-sm font-medium text-gray-200">
                Password
              </label>
              <div className="flex rounded-xl border border-white/10 bg-black/30 transition focus-within:border-pink-400 focus-within:ring-2 focus-within:ring-pink-400/20">
                <input
                  id="register-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  minLength={8}
                  required
                  className="min-w-0 flex-1 rounded-xl bg-transparent px-4 py-3.5 text-base text-white outline-none placeholder:text-gray-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="mr-2 my-1 rounded-lg px-3 text-sm font-semibold text-pink-300 transition hover:bg-pink-500/10 hover:text-pink-200 focus-visible:outline-offset-0"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="confirm-password" className="mb-2 block text-sm font-medium text-gray-200">
                Confirm password
              </label>
              <div className="flex rounded-xl border border-white/10 bg-black/30 transition focus-within:border-pink-400 focus-within:ring-2 focus-within:ring-pink-400/20">
                <input
                  id="confirm-password"
                  name="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  required
                  className="min-w-0 flex-1 rounded-xl bg-transparent px-4 py-3.5 text-base text-white outline-none placeholder:text-gray-500"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((visible) => !visible)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  aria-pressed={showConfirmPassword}
                  className="mr-2 my-1 rounded-lg px-3 text-sm font-semibold text-pink-300 transition hover:bg-pink-500/10 hover:text-pink-200 focus-visible:outline-offset-0"
                >
                  {showConfirmPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <label htmlFor="register-terms" className="flex cursor-pointer items-start gap-3 py-1 text-sm leading-6 text-gray-300">
              <input
                id="register-terms"
                name="terms"
                type="checkbox"
                required
                className="mt-1 h-4 w-4 shrink-0 rounded border-white/20 accent-pink-500"
              />
              <span>I agree to the Terms and Conditions.</span>
            </label>

            {error && (
              <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm leading-6 text-red-200">
                {error}
              </p>
            )}

            {message && (
              <p role="status" aria-live="polite" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm leading-6 text-amber-100">
                {message}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 py-3.5 font-semibold shadow-lg shadow-pink-600/25 transition hover:brightness-110 focus-visible:outline-offset-4 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Creating Account...' : 'Create Account →'}
            </button>
          </form>

          <p className="mt-7 border-t border-white/10 pt-6 text-center text-sm text-gray-400">
            Already have an account?{' '}
            <a href="/login" className="rounded font-semibold text-pink-300 transition hover:text-pink-200">
              Login
            </a>
          </p>
        </section>

        <a href="/" className="mt-7 block rounded text-center text-sm text-gray-400 transition hover:text-pink-300">
          ← Back to Home
        </a>
      </div>
    </main>
  )
}
