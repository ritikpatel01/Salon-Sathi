import CustomSelect from "./components/ui/CustomSelect.jsx";
import { lazy, Suspense, useState } from 'react'
import {
  BrowserRouter,
  Routes,
  Outlet,
  Route,
  Navigate,
} from 'react-router-dom'

import OwnerDashboardEntry from './components/OwnerDashboardEntry.jsx'
import ProtectedRoute from './components/ProtectedRoute.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import BrandLogo from './components/BrandLogo.jsx'
import salonImage from './assets/salon-hero.webp'

const CustomerDashboard = lazy(() => import('./pages/CustomerDashboard.jsx'))
const StaffDashboard = lazy(() => import('./pages/StaffDashboard.jsx'))
const StaffInvite = lazy(() => import('./pages/StaffInvite.jsx'))
const Login = lazy(() => import('./pages/Login.jsx'))
const PasswordRecovery = lazy(() => import('./pages/PasswordRecovery.jsx'))
const Register = lazy(() => import('./pages/Register.jsx'))
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'))
const PublicBooking = lazy(() => import('./pages/PublicBooking.jsx'))
const OwnerOnboarding = lazy(() => import('./pages/OwnerOnboarding.jsx'))


const features = [
  {
    icon: '▣',
    title: 'Online Booking',
    description: 'Let customers book 24/7',
  },
  {
    icon: '♧',
    title: 'Customer Management',
    description: 'Keep all customer details',
  },
  {
    icon: '♙',
    title: 'Staff & Roles',
    description: 'Manage your team easily',
  },
  {
    icon: '◇',
    title: 'Inventory',
    description: 'Track products & stock',
  },
  {
    icon: '▥',
    title: 'Reports & Insights',
    description: 'Know your business growth',
  },
]

const appointments = [
  ['10:00 AM', 'Hair Cut'],
  ['11:30 AM', 'Facial'],
  ['02:00 PM', 'Hair Color'],
]

function HomePage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [actionMessage, setActionMessage] = useState('')
  const [formMessage, setFormMessage] = useState('')
  const [billingCycle, setBillingCycle] = useState('monthly')
 
  function showActionMessage(message) {
    setActionMessage(message)
  }

  function handleContactSubmit(event) {
    event.preventDefault()
    setFormMessage(
      "This form isn't connected to an email or messaging service yet, so your message has not been sent.",
    )
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#08050c] text-white">

      {/* NAVBAR */}
      <nav aria-label="Main navigation" className="relative z-50 border-b border-white/10 bg-black/90">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-12">
          <a href="#home" className="flex min-w-0 shrink-0 items-center" aria-label="SalonSathi home">
            <BrandLogo className="h-11 w-auto max-w-[165px] object-contain sm:h-14 sm:max-w-[220px]" />
          </a>

          {/* DESKTOP NAVIGATION */}
          <div className="hidden items-center gap-6 text-sm text-gray-300 lg:flex lg:gap-9">
            <a href="#home" className="rounded-full border border-pink-500/60 px-4 py-2 text-pink-300">Home</a>
            <a href="#features" className="transition hover:text-pink-400">Features</a>
            <a href="#pricing" className="transition hover:text-pink-400">Pricing</a>
            <a href="#about" className="transition hover:text-pink-400">About</a>
            <a href="#contact" className="transition hover:text-pink-400">Contact</a>
          </div>

          {/* DESKTOP ACTIONS */}
        <div className="hidden shrink-0 items-center gap-3 lg:flex">
  <a
    href="/login"
    className="rounded-full border border-pink-400/70 px-5 py-3 text-sm transition hover:bg-pink-500/10"
  >
    Login
  </a>

  <a
    href="/register"
    className="rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 px-5 py-3 text-sm font-semibold shadow-lg shadow-pink-600/30 transition hover:scale-105"
  >
    Get Started →
  </a>
</div>

          {/* MOBILE ACTIONS */}
          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <a
              href="/login"
              className="rounded-full border border-pink-400/70 px-4 py-2.5 text-sm transition hover:bg-pink-500/10"
            >
              Login
            </a>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-navigation"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-pink-500/30 text-2xl text-pink-400 transition hover:bg-pink-500/10"
            >
              {mobileMenuOpen ? '×' : '☰'}
            </button>
          </div>
        </div>

        {/* MOBILE NAVIGATION */}
        <div id="mobile-navigation" hidden={!mobileMenuOpen} className="border-t border-white/10 bg-[#100817] px-5 py-5 lg:hidden">
            <div className="flex flex-col gap-5 text-sm text-gray-200">
              <a onClick={() => setMobileMenuOpen(false)} href="#home">Home</a>
              <a onClick={() => setMobileMenuOpen(false)} href="#features">Features</a>
              <a onClick={() => setMobileMenuOpen(false)} href="#pricing">Pricing</a>
              <a onClick={() => setMobileMenuOpen(false)} href="#about">About</a>
              <a onClick={() => setMobileMenuOpen(false)} href="#contact">Contact</a>
              <div className="flex gap-3 border-t border-white/10 pt-5">
                <a
                  href="/login"
                  className="flex-1 rounded-full border border-pink-400/60 px-4 py-3 text-center"
                >
                  Login
                </a>
                <a
                  href="/register"
                  className="flex-1 rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 px-4 py-3 text-center font-semibold"
                >
                  Get Started →
                </a>
              </div>
            </div>
          </div>
      </nav>

      {/* HERO SECTION */}
      <section id="home" className="relative mx-auto grid max-w-[1500px] items-center gap-9 px-4 py-9 sm:gap-12 sm:px-6 sm:py-16 lg:grid-cols-2 lg:gap-12 lg:px-12 lg:py-20">

        {/* BACKGROUND GLOW */}
        <div className="pointer-events-none absolute -left-40 top-20 h-96 w-96 rounded-full bg-purple-700/20 blur-[130px]" />

        <div className="pointer-events-none absolute right-0 top-10 h-96 w-96 rounded-full bg-pink-600/15 blur-[130px]" />

        {/* LEFT CONTENT */}
        <div className="relative z-10">

          <div className="mb-5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-pink-500/60 bg-pink-500/10 px-4 py-2.5 text-xs text-pink-200 sm:mb-7 sm:py-3 sm:text-sm">
            ✨ Salon Management SaaS for Nepal
          </div>

          <h1 className="max-w-2xl text-3xl font-extrabold leading-[1.12] tracking-tight sm:text-5xl lg:text-6xl xl:text-7xl">
            Run Your Salon Business,{' '}
            <span className="bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
              Effortlessly
            </span>
          </h1>

          <p className="mt-5 max-w-xl text-base leading-7 text-gray-400 sm:mt-7 sm:leading-8 sm:text-lg">
            Appointment booking, customer management, staff, inventory
            and reporting in one salon management platform.
          </p>

          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3 text-sm text-gray-200 sm:mt-8 sm:gap-y-4">
            <span>🟣 Save Time</span>
            <span>🟣 Grow Revenue</span>
            <span>🟣 Delight Customers</span>
          </div>

          <div className="mt-6 flex flex-col gap-3 text-sm sm:mt-10 sm:flex-row sm:flex-wrap sm:gap-4 sm:text-base">
            <a
              href="/register"
              className="w-full rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 px-6 py-3.5 text-center font-bold shadow-xl shadow-pink-600/30 transition hover:scale-105 sm:w-auto sm:px-9 sm:py-4"
            >
              Create an Account →
            </a>

            <button type="button" onClick={() => showActionMessage('The SalonSathi demo is not available yet.')} className="w-full rounded-full border border-pink-300/70 px-6 py-3.5 text-center font-semibold sm:w-auto sm:px-9 sm:py-4 transition hover:bg-pink-500/10">
              ▶ Watch Demo
            </button>
          </div>

          <div className="mt-9 flex items-center gap-4 sm:mt-10">
            <div className="flex -space-x-3">
              <div className="h-11 w-11 rounded-full border-2 border-black bg-pink-300" />
              <div className="h-11 w-11 rounded-full border-2 border-black bg-purple-300" />
              <div className="h-11 w-11 rounded-full border-2 border-black bg-fuchsia-400" />
            </div>

            <p className="text-sm leading-6 text-gray-300">
              <span className="font-bold text-pink-400">Built for</span>
              <br />
              Salon owners across Nepal
            </p>
          </div>
        </div>

        {/* RIGHT IMAGE AND CARDS */}
        <div className="relative z-10 mx-auto w-full min-w-0 max-w-2xl">

          {/* SALON IMAGE - NO CROPPING OR OVERLAY */}
          <div className="overflow-hidden rounded-3xl border border-pink-500/30 bg-[#160c1c] shadow-2xl shadow-purple-950">
            <img
              src={salonImage}
              alt="Hair stylist working with a salon customer"
              className="block h-auto w-full object-contain"
            />
          </div>

          {/* DASHBOARD CARDS BELOW IMAGE */}
          <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 sm:mt-6 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">

            {/* REVENUE CARD */}
            <div className="rounded-2xl border border-pink-500/40 bg-[#180d20]/95 p-4 shadow-xl shadow-pink-950/20 sm:p-5">

              <div className="flex items-center justify-between">
                <p className="text-sm text-gray-400">
                  Dashboard Preview
                </p>

                <span className="text-2xl text-pink-400">
                  ▥
                </span>
              </div>

              <h3 className="mt-4 text-xl font-bold sm:text-2xl">
                Example summary
              </h3>

              <p className="mt-2 text-sm text-green-400">
                Illustrative only · no live salon data
              </p>

              <div className="mt-5 h-1 rounded-full bg-pink-500/20">
                <div className="h-1 w-3/4 rounded-full bg-pink-500" />
              </div>
            </div>

            {/* APPOINTMENT CARD */}
            <div className="rounded-2xl border border-pink-500/50 bg-[#160c1c]/95 p-4 shadow-xl shadow-purple-950/20 sm:p-5">

              <h3 className="mb-4 font-semibold text-pink-300">
                ▣ Today's Appointments
              </h3>

              {appointments.map(([time, service]) => (
                <div
                  key={time}
                  className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-xs sm:text-sm last:mb-0"
                >
                  <span className="whitespace-nowrap text-pink-400">
                    {time}
                  </span>

                  <span>{service}</span>

                  <span className="text-green-400">✓</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES */}


{/* FEATURES SECTION */}
<section
  id="features"
  className="relative mx-auto max-w-[1500px] px-4 py-12 sm:px-6 sm:py-20 lg:px-12 lg:py-24"
>
  <div className="mx-auto mb-10 max-w-2xl text-center sm:mb-14">
    <span className="inline-block rounded-full border border-pink-500/40 bg-pink-500/10 px-5 py-2 text-sm text-pink-300">
      Everything Your Salon Needs
    </span>

    <h2 className="mt-5 text-3xl font-bold sm:mt-6 sm:text-4xl lg:text-5xl">
      Powerful Features for
      <span className="block bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
        Growing Your Salon
      </span>
    </h2>

    <p className="mt-5 text-gray-400 leading-7">
      Manage your salon operations, serve customers better and
      grow your business with one simple platform.
    </p>
  </div>

  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-6">
    {features.map((feature, index) => (
      <div
        key={feature.title}
        className={`group rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-5 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60 hover:shadow-xl hover:shadow-pink-950/30 sm:p-7 lg:col-span-2 ${
  index === 3 ? 'lg:col-start-2' : ''
}`}
      >
        <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/10 text-3xl text-pink-400 transition group-hover:bg-pink-500/20">
          {feature.icon}
        </div>

        <h3 className="text-xl font-semibold text-white">
          {feature.title}
        </h3>

        <p className="mt-3 leading-7 text-gray-400">
          {feature.description}
        </p>

        <div className="mt-6 text-sm font-semibold text-pink-400">
          Explore Feature →
        </div>
      </div>
    ))}
  </div>
</section>

       {/* HOW IT WORKS SECTION */}
      <section
        id="how-it-works"
        className="relative mx-auto max-w-[1500px] px-4 py-12 sm:px-6 sm:py-20 lg:px-12 lg:py-24"
      >
        <div className="mx-auto mb-10 max-w-2xl text-center sm:mb-16">
          <span className="inline-block rounded-full border border-pink-500/40 bg-pink-500/10 px-5 py-2 text-sm text-pink-300">
            Simple & Easy Process
          </span>

          <h2 className="mt-5 text-3xl font-bold sm:mt-6 sm:text-4xl lg:text-5xl">
            How SalonSathi
            <span className="block bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
              Works
            </span>
          </h2>

          <p className="mt-5 leading-7 text-gray-400">
            Get your salon online and manage your entire business
            with just three simple steps.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">

          {/* STEP 1 */}
          <div className="group rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-5 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60 sm:p-8">
            <div className="mb-7 flex h-16 w-16 items-center justify-center rounded-2xl border border-pink-500/30 bg-pink-500/10 text-2xl font-bold text-pink-400">
              01
            </div>

            <h3 className="text-xl font-semibold">
              Create Your Salon Profile
            </h3>

            <p className="mt-4 leading-7 text-gray-400">
              Register your salon and add your business details,
              services, prices and working hours.
            </p>
          </div>

          {/* STEP 2 */}
          <div className="group rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-5 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60 sm:p-8">
            <div className="mb-7 flex h-16 w-16 items-center justify-center rounded-2xl border border-pink-500/30 bg-pink-500/10 text-2xl font-bold text-pink-400">
              02
            </div>

            <h3 className="text-xl font-semibold">
              Manage Your Daily Operations
            </h3>

            <p className="mt-4 leading-7 text-gray-400">
              Manage appointments, customers, staff and inventory
              from one simple dashboard.
            </p>
          </div>

          {/* STEP 3 */}
          <div className="group rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-5 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60 sm:p-8">
            <div className="mb-7 flex h-16 w-16 items-center justify-center rounded-2xl border border-pink-500/30 bg-pink-500/10 text-2xl font-bold text-pink-400">
              03
            </div>

            <h3 className="text-xl font-semibold">
              Grow Your Salon Business
            </h3>

            <p className="mt-4 leading-7 text-gray-400">
              Track your bookings, review completed service value and understand
              your salon's activity.
            </p>
          </div>

        </div>
      </section>


      {/* PRICING SECTION */}
      <section
        id="pricing"
        className="relative mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24"
      >
        <div className="mx-auto mb-10 max-w-2xl text-center sm:mb-12">
          <span className="inline-flex rounded-full border border-pink-500/30 bg-pink-500/[0.08] px-4 py-2 text-sm font-medium text-pink-200">Simple, Transparent Pricing</span>
          <h2 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">Choose the Plan That Fits Your Salon</h2>
          <p className="mt-4 leading-7 text-gray-400">Practical tools and straightforward NPR pricing as your salon grows.</p>
          <div role="group" aria-label="Billing cycle" className="mt-6 inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#100817] p-1">
            <button type="button" aria-pressed={billingCycle === 'monthly'} onClick={() => setBillingCycle('monthly')} className={`rounded-lg px-4 py-2.5 text-sm transition-all duration-300 ${billingCycle === 'monthly' ? 'bg-white/10 text-white shadow-sm' : 'text-gray-400 hover:text-white'}`}>Monthly</button>
            <button type="button" aria-pressed={billingCycle === 'yearly'} onClick={() => setBillingCycle('yearly')} className={`rounded-lg px-4 py-2.5 text-sm transition-all duration-300 ${billingCycle === 'yearly' ? 'bg-white/10 text-white shadow-sm' : 'text-gray-400 hover:text-white'}`}>Yearly{billingCycle === 'yearly' && <span className="ml-2 rounded-full bg-emerald-400/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">Save up to 17%</span>}</button>
          </div>
        </div>

        <div className="grid items-stretch gap-5 lg:grid-cols-3">
          {[
            {
              name: 'Starter',
              monthly: 'NPR 0',
              yearly: 'NPR 0',
              subtitle: 'Free tier for solo & small salons',
              features: ['1 salon branch', 'Up to 3 staff', 'Core online booking & dashboard'],
              button: 'Get Started Free',
            },
            {
              name: 'Pro',
              monthly: 'NPR 999',
              yearly: 'NPR 9,999',
              subtitle: 'For growing salons managing daily bookings & staff',
              features: ['Unlimited appointments', 'Up to 15 staff', 'Daily Earnings & CSV export', 'Inventory & payment tracking (Cash, eSewa, Khalti, Bank Transfer)'],
              button: 'Start 14-Day Pro Trial →',
              popular: true,
            },
            {
              name: 'Enterprise',
              monthly: 'NPR 2,499',
              yearly: 'NPR 24,999',
              subtitle: 'For multi-branch salons & large teams',
              features: ['Multiple branches', 'Unlimited staff', 'Priority support', 'Advanced reports & controls'],
              button: 'Create Owner Account',
            },
          ].map((plan) => (
            <article key={plan.name} className={`relative flex flex-col rounded-2xl border p-5 transition-all duration-300 hover:-translate-y-0.5 sm:p-7 ${plan.popular ? 'border-fuchsia-400/45 bg-gradient-to-b from-fuchsia-500/[0.12] via-[#170d20] to-[#100817] shadow-xl shadow-fuchsia-950/25 lg:-translate-y-1' : 'border-white/10 bg-gradient-to-br from-[#170d20] to-[#0d0812]'}`}>
              {plan.popular && <span className="absolute right-5 top-5 rounded-full border border-pink-300/20 bg-pink-300/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-pink-200">Most Popular</span>}
              <h3 className="text-xl font-semibold">{plan.name}</h3>
              <p className="mt-2 min-h-12 max-w-xs text-sm leading-6 text-gray-400">{plan.subtitle}</p>
              <p className="mt-4 text-3xl font-bold tracking-tight sm:mt-5">{plan[billingCycle]}<span className="ml-1 text-sm font-normal text-gray-500">/ {billingCycle === 'yearly' ? 'year' : 'month'}</span></p>
              {billingCycle === 'yearly' && plan.name !== 'Starter' && <p className="mt-1 text-xs text-gray-500">Billed yearly</p>}
              <a href="/register" className={`mt-5 inline-flex min-h-12 items-center justify-center rounded-xl px-4 py-3 text-sm font-semibold transition-all duration-300 hover:-translate-y-0.5 sm:mt-6 ${plan.popular ? 'bg-gradient-to-r from-pink-600 to-fuchsia-500 text-white shadow-lg shadow-pink-600/20 hover:brightness-110' : 'border border-white/10 bg-white/[0.02] text-gray-100 hover:border-pink-400/30 hover:bg-pink-500/[0.05]'}`}>{plan.button}</a>
              <ul className="mt-5 space-y-2.5 border-t border-white/[0.08] pt-4 sm:mt-6 sm:space-y-3 sm:pt-5">
                {plan.features.map((feature) => <li key={feature} className="flex items-start gap-2.5 text-sm leading-6 text-gray-300"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-1 h-4 w-4 shrink-0 text-pink-300"><path d="m5 12 4 4L19 6" /></svg><span>{feature}</span></li>)}
              </ul>
            </article>
          ))}
        </div>
        <p className="mx-auto mt-6 max-w-5xl text-center text-xs leading-5 text-gray-500">Manual / Sandbox billing mode — eligible owners can start a 14-day Pro trial or submit plan requests directly inside the Owner Dashboard. Creating an account does not charge your card.</p>
      </section>



      {/* WHY CHOOSE SALONSATHI SECTION */}
      <section
        id="about"
        className="relative mx-auto max-w-[1500px] px-4 py-16 sm:px-6 sm:py-20 lg:px-12 lg:py-24"
      >
        <div className="mx-auto mb-16 max-w-2xl text-center">
          <span className="inline-block rounded-full border border-pink-500/40 bg-pink-500/10 px-5 py-2 text-sm text-pink-300">
            Why SalonSathi?
          </span>

          <h2 className="mt-5 text-3xl font-bold sm:mt-6 sm:text-4xl lg:text-5xl">
            Everything Your Salon Needs,
            <span className="block bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
              In One Place
            </span>
          </h2>

          <p className="mt-5 leading-7 text-gray-400">
            Spend less time managing tasks and more time growing
            your salon business with SalonSathi.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">

          {/* SAVE TIME */}
          <div className="rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-7 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60">
            <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/10 text-3xl text-pink-400">
              ◷
            </div>
            <h3 className="text-xl font-semibold">Save Time</h3>
            <p className="mt-3 leading-7 text-gray-400">
              Manage appointments, customers and daily tasks
              from one convenient platform.
            </p>
          </div>

          {/* GROW REVENUE */}
          <div className="rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-7 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60">
            <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/10 text-3xl text-pink-400">
              ↗
            </div>
            <h3 className="text-xl font-semibold">Grow Revenue</h3>
            <p className="mt-3 leading-7 text-gray-400">
              Review appointment activity and completed service value
              to understand how your business is performing.
            </p>
          </div>

          {/* CUSTOMER EXPERIENCE */}
          <div className="rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-7 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60">
            <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/10 text-3xl text-pink-400">
              ♡
            </div>
            <h3 className="text-xl font-semibold">Happy Customers</h3>
            <p className="mt-3 leading-7 text-gray-400">
              Keep customer records and appointments organized
              for a better customer experience.
            </p>
          </div>

          {/* EASY MANAGEMENT */}
          <div className="rounded-2xl border border-pink-500/20 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-7 transition duration-300 hover:-translate-y-2 hover:border-pink-500/60">
            <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-xl border border-pink-500/30 bg-pink-500/10 text-3xl text-pink-400">
              ◈
            </div>
            <h3 className="text-xl font-semibold">Easy Management</h3>
            <p className="mt-3 leading-7 text-gray-400">
              Access your salon management tools online
              and stay organized wherever you are.
            </p>
          </div>

        </div>
      </section>


     
      {/* FAQ SECTION */}
      <section
        id="faq"
        className="relative mx-auto max-w-[1100px] px-4 py-16 sm:px-6 sm:py-20 lg:px-12 lg:py-24"
      >
        <div className="mx-auto mb-14 max-w-2xl text-center">
          <span className="inline-block rounded-full border border-pink-500/40 bg-pink-500/10 px-5 py-2 text-sm font-medium text-pink-300">
            SALONSATHI SUPPORT
          </span>

          <h2 className="mt-6 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
            Frequently Asked
            <span className="block bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
              Questions
            </span>
          </h2>

          <p className="mt-5 leading-7 text-gray-400">
            Everything you need to know about managing your
            salon with SalonSathi.
          </p>
        </div>

        <div className="mx-auto max-w-4xl space-y-4">
          {[
            {
              question: 'What is SalonSathi, and how can it help my salon?',
              answer:
                'SalonSathi is a salon management platform designed to bring appointments, customer records, staff and business operations together in one place.',
            },
              {
              question: 'Is SalonSathi suitable for small salons and barber shops?',
              answer:
                'SalonSathi is designed for independent salons, beauty parlours and barber shops, with subscription terms to be announced after they are finalized.',
            },
            {
              question: 'Are subscriptions or free trials available now?',
              answer:
                'No. Plan names, prices and trial terms are still being finalized. This site does not collect payments or start a trial.',
            },
            {
              question: 'Can I manage appointments and customer information?',
              answer:
                'SalonSathi is designed to help you organize appointment schedules and customer records from one dashboard.',
            },
            {
              question: 'How can I contact SalonSathi for help?',
              answer:
                'You will be able to contact the SalonSathi support team through the contact options provided on our website once support channels are launched.',
            },
          ].map((item, index) => (
            <details
              key={index}
              className="group rounded-xl border border-white/10 bg-gradient-to-br from-[#190d20] to-[#0d0812] p-5 transition duration-300 hover:border-pink-500/40 sm:p-6"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-5 font-semibold leading-6 text-gray-100">
                <span className="flex items-start gap-4">
                  <span className="text-sm font-semibold text-pink-400">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  {item.question}
                </span>

                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-pink-500/30 text-lg text-pink-400 transition duration-300 group-open:rotate-45 group-open:bg-pink-500/10">
                  +
                </span>
              </summary>

              <p className="mt-5 border-t border-white/10 pt-5 pl-9 text-sm leading-7 text-gray-400">
                {item.answer}
              </p>
            </details>
          ))}
        </div>

        {/* FAQ SUPPORT MESSAGE */}
        <div className="mx-auto mt-12 max-w-4xl rounded-2xl border border-pink-500/20 bg-gradient-to-r from-[#1b1020] to-[#100817] p-8 text-center">
          <h3 className="text-xl font-semibold">
            Still have questions?
          </h3>

          <p className="mt-3 text-sm leading-6 text-gray-400">
            We're here to help you understand how SalonSathi
            can support your salon business.
          </p>

          <a
            href="#contact"
            className="mt-6 inline-flex rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 px-7 py-3 text-sm font-semibold transition hover:scale-105"
          >
            Contact Our Team →
          </a>
        </div>
      </section>



      {/* CONTACT SECTION */}
      <section
        id="contact"
        className="relative mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24"
      >
        <div className="mx-auto mb-10 max-w-2xl text-center sm:mb-12">
          <span className="inline-flex rounded-full border border-pink-500/30 bg-pink-500/[0.08] px-4 py-2 text-sm font-medium text-pink-200">Contact &amp; Onboarding</span>
          <h2 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">Let’s Talk About Your Salon</h2>
          <p className="mt-4 leading-7 text-gray-400">Questions about setup, plans, or onboarding your team? Send us a message or explore self-serve tools below.</p>
        </div>

        <div className="grid items-stretch gap-5 lg:grid-cols-2 lg:gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <article className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#191020] to-[#0d0812] p-5 sm:p-6">
              <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl border border-fuchsia-300/15 bg-fuchsia-300/[0.08] text-fuchsia-200"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="m5 12 4 4L19 6"/></svg></span><h3 className="text-base font-semibold">What We Can Help With</h3></div>
              <ul className="mt-4 space-y-2.5 text-sm text-gray-300">{['Salon & staff setup', 'NPR plan & 14-day trial guidance', 'Booking & daily earnings workflow'].map(item=><li key={item} className="flex items-start gap-2.5"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-4 w-4 shrink-0 text-pink-300"><path d="m5 12 4 4L19 6"/></svg>{item}</li>)}</ul>
            </article>

            <article className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#191020] to-[#0d0812] p-5 sm:p-6">
              <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl border border-fuchsia-300/15 bg-fuchsia-300/[0.08] text-fuchsia-200"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span><h3 className="text-base font-semibold">Quick Self-Serve Shortcuts</h3></div>
              <div className="mt-4 flex flex-col gap-2 text-sm">{[['Create Owner Account →','/register'],['Sign In →','/login'],['Reset Password →','/forgot-password']].map(([label,href])=><a key={href} href={href} className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-gray-200 transition hover:border-pink-400/25 hover:bg-pink-500/[0.04] hover:text-pink-200"><span>{label}</span><span aria-hidden="true" className="text-pink-300">↗</span></a>)}</div>
            </article>

            <article className="rounded-2xl border border-pink-400/15 bg-gradient-to-br from-[#1b1022] to-[#100a17] p-5 sm:col-span-2 sm:p-6 lg:col-span-1">
              <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl border border-pink-300/15 bg-pink-300/[0.08] text-pink-200"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg></span><h3 className="text-base font-semibold">Built for Nepal</h3></div>
              <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-gray-300">NPR billing</span><span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-gray-300">Asia/Kathmandu dates</span></div>
              <p className="mt-3 text-sm leading-6 text-gray-300">eSewa / Khalti / Bank Transfer / Cash tracking</p>
              <p className="mt-3 border-t border-white/[0.07] pt-3 text-xs leading-5 text-gray-500">Direct live support channels are launching soon.</p>
            </article>
          </div>

          <div className="relative rounded-2xl border border-fuchsia-400/25 bg-gradient-to-br from-[#1a1020] via-[#120b19] to-[#0d0812] p-5 shadow-xl shadow-fuchsia-950/15 sm:p-7 lg:p-8">
            <div className="pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-br from-fuchsia-500/[0.04] to-transparent"/>
            <div className="relative"><h3 className="text-xl font-bold">Send Us a Message</h3><p className="mt-2 text-sm leading-6 text-gray-400">This form is not connected to an inbox yet. Submitting it will not send a message.</p>
              <form className="mt-5 grid grid-cols-1 gap-3 sm:mt-6 sm:grid-cols-2 sm:gap-4" onSubmit={handleContactSubmit}>
                <label htmlFor="contact-name" className="text-sm font-medium text-gray-300">Full Name<input id="contact-name" name="name" type="text" autoComplete="name" required placeholder="Your name" className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-3.5 py-3 text-base text-white outline-none transition placeholder:text-gray-600 focus:border-fuchsia-500/60 focus:ring-1 focus:ring-fuchsia-500/40 sm:text-sm"/></label>
                <label htmlFor="contact-email" className="text-sm font-medium text-gray-300">Email Address<input id="contact-email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-3.5 py-3 text-base text-white outline-none transition placeholder:text-gray-600 focus:border-fuchsia-500/60 focus:ring-1 focus:ring-fuchsia-500/40 sm:text-sm"/></label>
                <label htmlFor="contact-salon" className="text-sm font-medium text-gray-300">Salon Name<input id="contact-salon" name="salon" type="text" autoComplete="organization" placeholder="Your salon" className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-3.5 py-3 text-base text-white outline-none transition placeholder:text-gray-600 focus:border-fuchsia-500/60 focus:ring-1 focus:ring-fuchsia-500/40 sm:text-sm"/></label>
                <label htmlFor="contact-topic" className="text-sm font-medium text-gray-300">Topic<CustomSelect id="contact-topic" name="topic" defaultValue="General Question" className="mt-2 w-full rounded-xl border border-white/10 bg-[#130d1a] px-3.5 py-3 text-base text-white outline-none transition focus:border-fuchsia-500/60 focus:ring-1 focus:ring-fuchsia-500/40 sm:text-sm"><option>General Question</option><option>Salon Onboarding</option><option>Pro / Enterprise Plans</option><option>Technical Feedback</option></CustomSelect></label>
                <label htmlFor="contact-message" className="text-sm font-medium text-gray-300 sm:col-span-2">Your Message<textarea id="contact-message" name="message" rows="4" required placeholder="Tell us what you would like to know..." className="mt-2 w-full min-w-0 resize-y rounded-xl border border-white/10 bg-black/25 px-3.5 py-3 text-base text-white outline-none transition placeholder:text-gray-600 focus:border-fuchsia-500/60 focus:ring-1 focus:ring-fuchsia-500/40 sm:text-sm"/></label>
                <div className="sm:col-span-2"><button type="submit" className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pink-600 to-fuchsia-500 px-6 py-3.5 text-sm font-semibold shadow-lg shadow-fuchsia-600/20 transition-all duration-300 hover:-translate-y-0.5 hover:brightness-110 sm:w-auto">Send Message <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>{formMessage&&<p role="alert" className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm leading-6 text-amber-100">{formMessage}</p>}</div>
              </form>
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="relative overflow-hidden border-t border-white/[0.08] bg-[#09060d] px-5 py-8 sm:px-8 sm:py-9 lg:px-12">
        <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-px w-48 -translate-x-1/2 bg-gradient-to-r from-transparent via-fuchsia-400/70 to-transparent" />
        <div className="mx-auto flex max-w-7xl items-center justify-center">
          <p className="whitespace-nowrap text-center text-[11px] tracking-normal text-gray-400 sm:text-xs sm:tracking-wide">© 2026 <span className="font-medium text-gray-300">SalonSathi</span><span className="mx-1.5 text-gray-600 sm:mx-2">·</span>Built for Salons in Nepal.</p>
        </div>
      </footer>

      {actionMessage && (
        <div role="status" aria-live="polite" className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-xl items-center justify-between gap-4 rounded-2xl border border-pink-500/40 bg-[#180d20] px-5 py-4 text-sm text-gray-100 shadow-2xl shadow-black/60">
          <p>{actionMessage}</p>
          <button type="button" onClick={() => setActionMessage('')} aria-label="Dismiss message" className="shrink-0 rounded-lg px-2 py-1 text-xl leading-none text-pink-300 hover:bg-pink-500/10">×</button>
        </div>
      )}

    </main>
  )
}


function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<div className="grid min-h-screen place-content-center bg-[#09000f] p-6 text-sm text-gray-300" role="status">Loading SalonSathi…</div>}>
      <Routes>
        <Route path="/book/:slug" element={<PublicBooking />} />
        <Route element={<AuthProvider><Outlet /></AuthProvider>}>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password/*" element={<PasswordRecovery />} />
          <Route path="/reset-password" element={<Navigate to="/forgot-password" replace />} />
          <Route path="/register" element={<Register />} />
          <Route path="/staff/invite/:token" element={<StaffInvite />} />

          {/* Salon Owner */}
          <Route element={<ProtectedRoute allowedRoles={["salonOwner"]} />}>
          <Route path="/owner/onboarding" element={<OwnerOnboarding />} />
            <Route
              path="/owner/dashboard"
            element={<OwnerDashboardEntry><Dashboard /></OwnerDashboardEntry>}
            />
          </Route>

          {/* Customer */}
          <Route element={<ProtectedRoute allowedRoles={["customer"]} />}>
            <Route
              path="/customer/dashboard"
              element={<CustomerDashboard />}
            />
          </Route>

          {/* Staff */}
          <Route element={<ProtectedRoute allowedRoles={["staff"]} />}>
            <Route
              path="/staff/dashboard"
              element={<StaffDashboard />}
            />
          </Route>
        </Route>
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
