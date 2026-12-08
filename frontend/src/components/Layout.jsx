import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';

const LINKS = {
  GUEST: [{ to: '/providers', label: 'Find a pro' }],
  CUSTOMER: [
    { to: '/providers', label: 'Find a pro' },
    { to: '/assistant', label: 'AI assistant' },
    { to: '/bookings', label: 'My bookings' },
    { to: '/complaints', label: 'Complaints' },
  ],
  PROVIDER: [
    { to: '/provider', label: 'Dashboard', end: true },
    { to: '/bookings', label: 'Bookings' },
    { to: '/provider/availability', label: 'Availability' },
    { to: '/provider/services', label: 'Services' },
    { to: '/provider/reviews', label: 'Reviews' },
    { to: '/provider/profile', label: 'Profile' },
  ],
  ADMIN: [
    { to: '/admin', label: 'Dashboard', end: true },
    { to: '/admin/providers', label: 'Providers' },
    { to: '/admin/users', label: 'Users' },
    { to: '/admin/catalog', label: 'Catalogue' },
    { to: '/bookings', label: 'Bookings' },
    { to: '/admin/reviews', label: 'Reviews' },
    { to: '/admin/complaints', label: 'Complaints' },
  ],
};

function Toasts() {
  const { toasts, dismissToast } = useNotifications();
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">{t.title}</p>
            <button className="text-xs text-slate-400" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
              ✕
            </button>
          </div>
          <p className="mt-1 text-sm text-slate-600">{t.message}</p>
          {t.data?.bookingId && (
            <Link to={`/bookings/${t.data.bookingId}`} className="mt-2 inline-block text-xs font-medium text-brand-700" onClick={() => dismissToast(t.id)}>
              View booking →
            </Link>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const { unreadCount, mode } = useNotifications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const links = LINKS[user?.role ?? 'GUEST'];

  const navClass = ({ isActive }) =>
    `rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900'}`;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">S</span>
            <span className="text-lg font-semibold">ServiceFlow</span>
          </Link>

          <nav className={`${open ? 'flex' : 'hidden'} absolute left-0 right-0 top-full flex-col border-b border-slate-200 bg-white p-2 md:static md:flex md:flex-row md:border-0 md:p-0`}>
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={navClass} onClick={() => setOpen(false)}>
                {link.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {user ? (
              <>
                <Link
                  to="/notifications"
                  className="relative rounded-full p-2 text-slate-600 hover:bg-slate-100"
                  aria-label={`Notifications, ${unreadCount} unread`}
                  title={mode === 'live' ? 'Live updates on' : 'Checking for updates every 30 s'}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0a3 3 0 11-6 0" />
                  </svg>
                  {unreadCount > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </Link>
                <Link to="/profile" className="hidden text-sm text-slate-700 hover:text-slate-900 sm:block">
                  {user.name}
                </Link>
                <button
                  className="rounded-md px-3 py-2 text-sm text-slate-600 hover:bg-slate-100"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
                  Log in
                </Link>
                <Link to="/register" className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700">
                  Sign up
                </Link>
              </>
            )}
            <button className="rounded-md p-2 text-slate-600 md:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">
              ☰
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-500">ServiceFlow · portfolio project</footer>
      {user && <Toasts />}
    </div>
  );
}
