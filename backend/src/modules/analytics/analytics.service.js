import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { requireOwnProfile } from '../providers/providers.service.js';

/**
 * Dashboard numbers. Computed with GROUP BY queries on demand; at this
 * project's scale that is fast. With much more data these would move to
 * pre-aggregated tables refreshed by a background job.
 */

const rows = async (query) => (await db.execute(query)).rows;
const toCounts = (list, key) => Object.fromEntries(list.map((r) => [r[key], r.total]));

export async function providerAnalytics(user) {
  const profile = await requireOwnProfile(user);
  const pid = profile.id;

  const [byStatus, monthly, topServices, [money], [upcoming]] = await Promise.all([
    rows(sql`SELECT status, count(*)::int AS total FROM bookings WHERE provider_id = ${pid} GROUP BY status`),
    rows(sql`
      SELECT to_char(date_trunc('month', scheduled_start), 'YYYY-MM') AS month,
             count(*)::int AS bookings,
             count(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
             coalesce(sum(price) FILTER (WHERE status = 'COMPLETED'), 0)::float AS revenue
      FROM bookings
      WHERE provider_id = ${pid} AND scheduled_start >= date_trunc('month', now()) - interval '5 months'
      GROUP BY 1 ORDER BY 1`),
    rows(sql`
      SELECT s.name AS service, count(*)::int AS bookings,
             coalesce(sum(b.price) FILTER (WHERE b.status = 'COMPLETED'), 0)::float AS revenue
      FROM bookings b JOIN services s ON s.id = b.service_id
      WHERE b.provider_id = ${pid}
      GROUP BY s.name ORDER BY bookings DESC LIMIT 5`),
    rows(sql`
      SELECT coalesce(sum(price) FILTER (WHERE status = 'COMPLETED'), 0)::float AS "totalRevenue",
             coalesce(avg(price) FILTER (WHERE status = 'COMPLETED'), 0)::float AS "averageBookingValue"
      FROM bookings WHERE provider_id = ${pid}`),
    rows(sql`
      SELECT count(*)::int AS total FROM bookings
      WHERE provider_id = ${pid} AND status = 'CONFIRMED' AND scheduled_start > now()`),
  ]);

  const statusCounts = toCounts(byStatus, 'status');
  const decided = (statusCounts.COMPLETED ?? 0) + (statusCounts.CANCELLED ?? 0) + (statusCounts.REJECTED ?? 0);
  return {
    statusCounts,
    totalBookings: byStatus.reduce((sum, r) => sum + r.total, 0),
    pendingRequests: statusCounts.PENDING ?? 0,
    upcomingConfirmed: upcoming.total,
    completionRate: decided ? Number(((statusCounts.COMPLETED ?? 0) / decided).toFixed(2)) : null,
    totalRevenue: money.totalRevenue,
    averageBookingValue: Number(money.averageBookingValue.toFixed(2)),
    averageRating: Number(profile.averageRating),
    reviewCount: profile.reviewCount,
    monthly,
    topServices,
  };
}

export async function adminStats() {
  const [usersByRole, providersByApproval, bookingsByStatus, daily, topCategories, [revenue], complaintsByStatus, aiUsage] =
    await Promise.all([
      rows(sql`SELECT role, count(*)::int AS total FROM users GROUP BY role`),
      rows(sql`SELECT approval_status AS status, count(*)::int AS total FROM provider_profiles GROUP BY approval_status`),
      rows(sql`SELECT status, count(*)::int AS total FROM bookings GROUP BY status`),
      rows(sql`
        SELECT to_char(d::date, 'YYYY-MM-DD') AS day, count(b.id)::int AS bookings
        FROM generate_series(current_date - 29, current_date, interval '1 day') AS d
        LEFT JOIN bookings b ON b.created_at::date = d::date
        GROUP BY d ORDER BY d`),
      rows(sql`
        SELECT c.name AS category, count(b.id)::int AS bookings
        FROM bookings b JOIN services s ON s.id = b.service_id JOIN service_categories c ON c.id = s.category_id
        GROUP BY c.name ORDER BY bookings DESC LIMIT 6`),
      rows(sql`SELECT coalesce(sum(price) FILTER (WHERE status = 'COMPLETED'), 0)::float AS total FROM bookings`),
      rows(sql`SELECT status, count(*)::int AS total FROM complaints GROUP BY status`),
      rows(sql`
        SELECT feature, count(*)::int AS calls,
               count(*) FILTER (WHERE status = 'ERROR')::int AS errors,
               coalesce(round(avg(latency_ms)), 0)::int AS "avgLatencyMs",
               coalesce(sum(input_tokens), 0)::int AS "inputTokens",
               coalesce(sum(output_tokens), 0)::int AS "outputTokens"
        FROM ai_interactions WHERE created_at > now() - interval '30 days'
        GROUP BY feature ORDER BY calls DESC`),
    ]);

  return {
    usersByRole: toCounts(usersByRole, 'role'),
    providersByApproval: toCounts(providersByApproval, 'status'),
    bookingsByStatus: toCounts(bookingsByStatus, 'status'),
    completedRevenue: revenue.total,
    complaintsByStatus: toCounts(complaintsByStatus, 'status'),
    dailyBookings: daily,
    topCategories,
    aiUsage,
  };
}
