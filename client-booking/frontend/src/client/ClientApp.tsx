import { useState } from 'react'
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { CalendarPlus, ChevronDown, ClipboardList, Home as HomeIcon, LogOut, MapPinned, UserRound } from 'lucide-react'
import { useClickOutside } from '../components/ui'
import { initials } from '../lib/format'
import { useSession } from '../lib/session'
import { Forgot, Login, Signup } from './Auth'
import ChatWidget from './ChatWidget'
import Home, { Brand } from './Home'
import { useAccountEvents } from './live'
import { FocusContext, MyBookingsPage, NewBookingPage, ProfilePage, TrackingPage } from './Portal'
import './client.css'

const SECTIONS = [
  { to: '/app/new', label: 'New booking', icon: CalendarPlus },
  { to: '/app/bookings', label: 'My bookings', icon: ClipboardList },
  { to: '/app/tracking', label: 'Live tracking', icon: MapPinned },
  { to: '/app/profile', label: 'My profile', icon: UserRound },
]

/** Signed-in shell: top navigation, the current section, and the AI assistant. */
function PortalLayout() {
  const { user, signOut } = useSession()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)
  const [focus, setFocus] = useState<string | null>(null)
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenu(false))
  const signedIn = !!user && user.role === 'customer'
  useAccountEvents(signedIn) // live booking updates, pushed from the dispatch app

  if (!signedIn) return <Navigate to="/login" replace />
  // The assistant is offered wherever a passenger might have a question about a ride.
  const showChat = !pathname.startsWith('/app/profile')

  return (
    <div className="portal">
      <header className="portal-top on-dark">
        <div className="inner">
          <Brand to="/app/new" />
          <nav className="portal-nav">
            {SECTIONS.map((s) => (
              <NavLink key={s.to} to={s.to} className={({ isActive }) => (isActive ? 'active' : '')}>
                <s.icon size={16} /> {s.label}
              </NavLink>
            ))}
          </nav>
          <div className="portal-user" ref={menuRef}>
            <button onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
              <span className="avatar">{initials(user.name)}</span>
              <span className="uname">{user.name}</span>
              <ChevronDown size={15} />
            </button>
            {menu && (
              <div className="menu">
                <NavLink to="/app/profile" onClick={() => setMenu(false)}><UserRound size={16} /> My profile</NavLink>
                <NavLink to="/" onClick={() => setMenu(false)}><HomeIcon size={16} /> Homepage</NavLink>
                <button onClick={() => void signOut().then(() => navigate('/'))}><LogOut size={16} /> Log out</button>
              </div>
            )}
          </div>
        </div>
      </header>
      <FocusContext.Provider value={setFocus}>
        <main className="portal-main">
          <Outlet />
        </main>
      </FocusContext.Provider>
      {showChat && <ChatWidget reference={focus} />}
    </div>
  )
}

/** Booking for a visitor who has not signed in: same steps, with log in / sign up asked just before payment. */
function GuestBooking() {
  const { user } = useSession()
  const [signedInAtStart] = useState(!!user && user.role === 'customer')
  if (signedInAtStart) return <Navigate to="/app/new" replace />
  return (
    <div className="portal">
      {/* No top bar here: the logo sits inside the photo header of the booking steps. */}
      <main className="portal-main">
        <NewBookingPage brand={<>
          <Brand to="/" />
          {user ? <Link to="/app/bookings" className="wz-head-link">My bookings</Link> : <Link to="/" className="wz-head-link">Back to homepage</Link>}
        </>} />
      </main>
    </div>
  )
}

export default function ClientApp() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/book" element={<GuestBooking />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/app" element={<PortalLayout />}>
        <Route index element={<Navigate to="new" replace />} />
        <Route path="new" element={<NewBookingPage />} />
        <Route path="bookings" element={<MyBookingsPage />} />
        <Route path="tracking" element={<TrackingPage />} />
        <Route path="tracking/:reference" element={<TrackingPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
