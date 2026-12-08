import { lazy, Suspense } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { Loading } from './components/ui.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { NotificationProvider } from './context/NotificationContext.jsx';
const AssistantPage = lazy(() => import('./pages/AssistantPage.jsx'));
import BookingDetailPage from './pages/BookingDetailPage.jsx';
import BookingsPage from './pages/BookingsPage.jsx';
import ComplaintsPage from './pages/ComplaintsPage.jsx';
import HomePage from './pages/HomePage.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import ProviderDetailPage from './pages/ProviderDetailPage.jsx';
import ProvidersPage from './pages/ProvidersPage.jsx';
import LoginPage from './pages/auth/LoginPage.jsx';
import RegisterPage from './pages/auth/RegisterPage.jsx';
const AdminCatalogPage = lazy(() => import('./pages/admin/AdminCatalogPage.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard.jsx'));
const AdminProvidersPage = lazy(() => import('./pages/admin/AdminProvidersPage.jsx'));
const AdminReviewsPage = lazy(() => import('./pages/admin/AdminReviewsPage.jsx'));
const AdminUsersPage = lazy(() => import('./pages/admin/AdminUsersPage.jsx'));
const ProviderAvailabilityPage = lazy(() => import('./pages/provider/ProviderAvailabilityPage.jsx'));
const ProviderDashboard = lazy(() => import('./pages/provider/ProviderDashboard.jsx'));
const ProviderProfilePage = lazy(() => import('./pages/provider/ProviderProfilePage.jsx'));
const ProviderReviewsPage = lazy(() => import('./pages/provider/ProviderReviewsPage.jsx'));
const ProviderServicesPage = lazy(() => import('./pages/provider/ProviderServicesPage.jsx'));

function NotFound() {
  return (
    <div className="py-20 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-4 inline-block text-brand-700">
        Go home
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <NotificationProvider>
          {/* Dashboards and the assistant are loaded on demand, so customers do not download chart code. */}
          <Suspense fallback={<Loading />}>
          <Routes>
            <Route element={<Layout />}>
              {/* Public */}
              <Route index element={<HomePage />} />
              <Route path="login" element={<LoginPage />} />
              <Route path="register" element={<RegisterPage />} />
              <Route path="providers" element={<ProvidersPage />} />
              <Route path="providers/:id" element={<ProviderDetailPage />} />

              {/* Any logged-in user */}
              <Route element={<ProtectedRoute />}>
                <Route path="bookings" element={<BookingsPage />} />
                <Route path="bookings/:id" element={<BookingDetailPage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="profile" element={<ProfilePage />} />
              </Route>

              <Route element={<ProtectedRoute roles={['CUSTOMER', 'PROVIDER']} />}>
                <Route path="complaints" element={<ComplaintsPage />} />
              </Route>

              <Route element={<ProtectedRoute roles={['CUSTOMER']} />}>
                <Route path="assistant" element={<AssistantPage />} />
              </Route>

              <Route path="provider" element={<ProtectedRoute roles={['PROVIDER']} />}>
                <Route index element={<ProviderDashboard />} />
                <Route path="profile" element={<ProviderProfilePage />} />
                <Route path="services" element={<ProviderServicesPage />} />
                <Route path="availability" element={<ProviderAvailabilityPage />} />
                <Route path="reviews" element={<ProviderReviewsPage />} />
              </Route>

              <Route path="admin" element={<ProtectedRoute roles={['ADMIN']} />}>
                <Route index element={<AdminDashboard />} />
                <Route path="providers" element={<AdminProvidersPage />} />
                <Route path="users" element={<AdminUsersPage />} />
                <Route path="catalog" element={<AdminCatalogPage />} />
                <Route path="reviews" element={<AdminReviewsPage />} />
                <Route path="complaints" element={<ComplaintsPage />} />
              </Route>

              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
          </Suspense>
        </NotificationProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
