
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo.jsx'
import api, { fetchCsrfToken } from '../api/axios'
import { useAuth } from '../context/useAuth.js'
import { exceedsPasswordByteLimit } from '../context/passwordPolicy.js'

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { setUser } = useAuth()
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  function clearFeedback() {
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    clearFeedback()

    const { email, password } = event.currentTarget.elements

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
      setError('Enter your password.')
      password.focus()
      return
    }
    if (exceedsPasswordByteLimit(password.value)) {
      setError('This password exceeds 72 bytes. Use Forgot password to set a new password.')
      password.focus()
      return
    }

    try {
      setLoading(true)

      // Get CSRF token before login
      const loginCsrfToken = await fetchCsrfToken()

      // Send login request
      const response = await api.post('/auth/login', {
        email: email.value.trim(),
        password: password.value,
      }, { _sessionCsrfToken: loginCsrfToken })

      const loggedInUser = response.data.user;

setUser(loggedInUser);

switch (loggedInUser.role) {
  case 'salonOwner':
    navigate('/owner/dashboard', { replace: true });
    break;

  case 'customer':
    navigate('/customer/dashboard', { replace: true });
    break;

  case 'staff':
    navigate('/staff/dashboard', { replace: true });
    break;

  default:
    setError('Your account has an unrecognized role.');
}

    } catch (err) {
      if (err.response?.status === 401) {
        setError('Invalid email or password.')
      } else if (err.response?.status === 403) {
        setError(
          err.response.data?.message ||
          'Request rejected. Please refresh and try again.'
        )
      } else if (err.response?.status === 429) {
        setError('Too many login attempts. Please try again later.')
      } else if (err.response?.data?.errors) {
        setError(
          err.response.data.errors
            .map((item) => item.message)
            .join(', ')
        )
      } else {
        setError(
          err.response?.data?.message ||
          'Unable to connect to the server. Please try again.'
        )
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="relative isolate flex min-h-screen items-center justify-center overflow-hidden bg-[#08050c] px-4 py-10 text-white sm:py-14">
      <div className="pointer-events-none absolute -left-40 top-1/4 h-96 w-96 rounded-full bg-purple-700/20 blur-[130px]" />
      <div className="pointer-events-none absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-pink-600/15 blur-[130px]" />

      <div className="relative z-10 w-full max-w-md">
        <a href="/" className="mb-8 flex justify-center rounded-lg" aria-label="SalonSathi home">
          <BrandLogo className="h-14 w-auto max-w-[220px] object-contain" />
        </a>

        <section className="rounded-3xl border border-pink-500/30 bg-gradient-to-br from-[#190d20]/95 to-[#0d0812]/95 p-6 shadow-2xl shadow-purple-950/40 backdrop-blur sm:p-9">
          <header className="mb-8 text-center">
            <span className="inline-flex rounded-full border border-pink-500/30 bg-pink-500/10 px-4 py-2 text-xs font-semibold tracking-[0.16em] text-pink-300">
              SALONSATHI WORKSPACE
            </span>
            <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">
              Welcome back
            </h1>
            <p className="mt-3 text-sm leading-6 text-gray-400">
              Sign in to manage your salon with confidence.
            </p>
          </header>

          {location.state?.notice && <p role="status" className="mb-5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">{location.state.notice}</p>}

          <form noValidate onSubmit={handleSubmit} onChange={clearFeedback} className="space-y-5">
            <div>
              <label htmlFor="login-email" className="mb-2 block text-sm font-medium text-gray-200">
                Email address
              </label>
              <input
                id="login-email"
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
              <div className="mb-2 flex items-center justify-between gap-3">
                <label htmlFor="login-password" className="block text-sm font-medium text-gray-200">
                  Password
                </label>
                <Link
                  to="/forgot-password"
                  className="rounded text-sm font-medium text-pink-300 transition hover:text-pink-200"
                >
                  Forgot password?
                </Link>
              </div>

              <div className="flex rounded-xl border border-white/10 bg-black/30 transition focus-within:border-pink-400 focus-within:ring-2 focus-within:ring-pink-400/20">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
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

            <div className="flex items-center justify-between gap-3 pt-1 text-sm">
              <label htmlFor="remember-me" className="flex cursor-pointer items-center gap-2.5 text-gray-300">
                <input
                  id="remember-me"
                  name="remember"
                  type="checkbox"
                  className="h-4 w-4 rounded border-white/20 accent-pink-500"
                />
                Remember me
              </label>
              <span className="text-xs text-gray-500">Secure salon access</span>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 py-3.5 font-semibold shadow-lg shadow-pink-600/25 transition hover:brightness-110 focus-visible:outline-offset-4 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Logging in...' : 'Login →'}
            </button>

            {error && (
              <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm leading-6 text-red-200">
                {error}
              </p>
            )}

          </form>

          <p className="mt-7 border-t border-white/10 pt-6 text-center text-sm text-gray-400">
            New to SalonSathi?{' '}
            <a href="/register" className="rounded font-semibold text-pink-300 transition hover:text-pink-200">
              Create an account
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
