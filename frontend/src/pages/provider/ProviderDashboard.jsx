import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAsync } from '../../hooks/useAsync.js';
import { providerApi } from '../../services/endpoints.js';
import { formatMoney } from '../../utils/format.js';
import { Alert, ButtonLink, Card, ErrorState, Loading, PageHeader, StatCard } from '../../components/ui.jsx';

export default function ProviderDashboard() {
  const profile = useAsync(() => providerApi.myProfile(), []);
  const stats = useAsync(() => providerApi.analytics(), []);

  if (profile.loading) return <Loading />;
  if (profile.error) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <p className="font-medium">{profile.error}</p>
        <ButtonLink to="/provider/profile" className="mt-4">
          Create your profile
        </ButtonLink>
      </Card>
    );
  }

  const p = profile.data;
  const s = stats.data;
  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${p.businessName}`} subtitle="Your bookings and earnings at a glance." />
      {p.approvalStatus === 'PENDING' && <Alert kind="warning">Your profile is waiting for administrator approval. Customers cannot see you yet, but you can set up services and availability.</Alert>}
      {p.approvalStatus === 'REJECTED' && <Alert>Your profile was not approved{p.rejectionReason ? `: ${p.rejectionReason}` : '.'} Update it and contact support.</Alert>}

      {stats.loading && <Loading />}
      {stats.error && <ErrorState message={stats.error} onRetry={stats.reload} />}
      {s && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Pending requests" value={s.pendingRequests} hint="Waiting for your answer" />
            <StatCard label="Upcoming jobs" value={s.upcomingConfirmed} />
            <StatCard label="Earned (completed)" value={formatMoney(s.totalRevenue)} hint={`Avg ${formatMoney(s.averageBookingValue)}`} />
            <StatCard label="Rating" value={s.reviewCount ? `${s.averageRating.toFixed(1)} ★` : '—'} hint={`${s.reviewCount} reviews · ${s.completionRate == null ? 'no closed jobs' : `${Math.round(s.completionRate * 100)}% completed`}`} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="mb-4 font-semibold">Bookings per month</h2>
              {s.monthly.length === 0 ? (
                <p className="text-sm text-slate-500">No bookings in the last 6 months.</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={s.monthly}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="month" fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="bookings" name="All" fill="#c7d2fe" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="completed" name="Completed" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
            <Card>
              <h2 className="mb-4 font-semibold">Revenue per month</h2>
              {s.monthly.length === 0 ? (
                <p className="text-sm text-slate-500">No completed jobs yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={s.monthly}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="month" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v) => formatMoney(v)} />
                    <Line type="monotone" dataKey="revenue" stroke="#4f46e5" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </Card>
          </div>
          <Card>
            <h2 className="mb-3 font-semibold">Top services</h2>
            {s.topServices.length === 0 ? (
              <p className="text-sm text-slate-500">No bookings yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Service</th>
                    <th>Bookings</th>
                    <th>Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {s.topServices.map((t) => (
                    <tr key={t.service} className="border-t border-slate-100">
                      <td className="py-2">{t.service}</td>
                      <td>{t.bookings}</td>
                      <td>{formatMoney(t.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
