import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useAsync } from '../hooks/useAsync.js';
import { getErrorCode } from '../services/api.js';
import { bookingApi, providerApi } from '../services/endpoints.js';
import { formatDay, formatMoney, formatTime, groupByDay, newIdempotencyKey, timeAgo } from '../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Loading, Pagination, Stars, Textarea } from '../components/ui.jsx';

export default function ProviderDetailPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const provider = useAsync(() => providerApi.get(id), [id]);
  const services = useAsync(() => providerApi.services(id), [id]);

  if (provider.loading) return <Loading />;
  if (provider.error) return <ErrorState message={provider.error} onRetry={provider.reload} />;
  const p = provider.data;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <h1 className="text-2xl font-semibold">{p.businessName}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {p.city}
            {p.serviceArea ? ` · serves ${p.serviceArea}` : ''} · {p.experienceYears} years experience
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm">
            <Stars value={p.averageRating} /> {p.averageRating.toFixed(1)} · {p.reviewCount} reviews
          </p>
          {p.description && <p className="mt-4 whitespace-pre-line text-slate-700">{p.description}</p>}
        </Card>
        <Reviews providerId={id} />
      </div>
      <BookingPanel providerId={id} services={services} initialServiceId={search.get('serviceId')} />
    </div>
  );
}

function BookingPanel({ providerId, services, initialServiceId }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [serviceId, setServiceId] = useState(initialServiceId ?? '');
  const [slotId, setSlotId] = useState(null);
  const [description, setDescription] = useState('');
  const slots = useAsync(() => providerApi.slots(providerId), [providerId]);
  const action = useAction();
  // One key per booking ATTEMPT. A retry of the same attempt reuses it, so the server books at most once.
  const idempotencyKey = useRef(newIdempotencyKey());

  const chosenService = useMemo(() => (services.data ?? []).find((s) => s.service.id === serviceId), [services.data, serviceId]);
  const days = useMemo(() => groupByDay(slots.data ?? []), [slots.data]);

  const submit = async () => {
    const booking = await action.run(async () => {
      try {
        return await bookingApi.create({ slotId, serviceId, ...(description.trim() && { description: description.trim() }) }, idempotencyKey.current);
      } catch (err) {
        // Someone else took the slot: refresh the times and start a fresh attempt with a new key.
        if (getErrorCode(err) === 'SLOT_UNAVAILABLE') {
          setSlotId(null);
          idempotencyKey.current = newIdempotencyKey();
          slots.reload();
        }
        throw err;
      }
    });
    if (booking) navigate(`/bookings/${booking.id}`, { state: { justBooked: true } });
  };

  return (
    <Card className="h-fit lg:sticky lg:top-20">
      <h2 className="text-lg font-semibold">Book this provider</h2>
      {services.loading && <Loading />}
      {services.data?.length === 0 && <p className="mt-2 text-sm text-slate-500">This provider has not listed any services yet.</p>}
      {services.data?.length > 0 && (
        <div className="mt-4 space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-700">1. Service</p>
            {services.data.map((s) => (
              <label key={s.id} className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 text-sm ${serviceId === s.service.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
                <span>
                  <input type="radio" className="mr-2" checked={serviceId === s.service.id} onChange={() => setServiceId(s.service.id)} />
                  {s.service.name}
                  <span className="block pl-5 text-xs text-slate-500">about {s.estimatedDurationMinutes} min</span>
                </span>
                <span className="font-semibold">{formatMoney(s.price)}</span>
              </label>
            ))}
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">2. Time (next 14 days)</p>
            {slots.loading && <Loading label="Loading times…" />}
            {slots.error && <ErrorState message={slots.error} onRetry={slots.reload} />}
            {slots.data?.length === 0 && <p className="text-sm text-slate-500">No open times right now. Check back later.</p>}
            <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
              {days.map(({ day, items }) => (
                <div key={day}>
                  <p className="text-xs font-medium uppercase text-slate-500">{formatDay(items[0].startTime)}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {items.map((slot) => (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => {
                          // A different choice is a different booking, so it gets its own key.
                          if (slot.id !== slotId) idempotencyKey.current = newIdempotencyKey();
                          setSlotId(slot.id);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-xs ${slotId === slot.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 hover:border-brand-400'}`}
                      >
                        {formatTime(slot.startTime)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <Field label="3. Describe the job (optional)">
            <Textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs doing? Any access details?" />
          </Field>

          <Alert>{action.error}</Alert>
          {!user && (
            <Alert kind="info">
              <Link to="/login" className="font-medium underline">
                Log in
              </Link>{' '}
              as a customer to book.
            </Alert>
          )}
          {user && user.role !== 'CUSTOMER' && <Alert kind="info">Only customer accounts can book.</Alert>}
          <Button className="w-full" busy={action.busy} disabled={!serviceId || !slotId || user?.role !== 'CUSTOMER'} onClick={submit}>
            {chosenService ? `Request booking · ${formatMoney(chosenService.price)}` : 'Request booking'}
          </Button>
          <p className="text-xs text-slate-500">The provider confirms or declines your request. You are not charged online.</p>
        </div>
      )}
    </Card>
  );
}

function Reviews({ providerId }) {
  const [page, setPage] = useState(1);
  const reviews = useAsync(() => providerApi.reviews(providerId, { page, limit: 5 }), [providerId, page]);
  const meta = reviews.data?.meta;

  return (
    <Card>
      <h2 className="text-lg font-semibold">Reviews</h2>
      {reviews.loading && <Loading />}
      {reviews.error && <ErrorState message={reviews.error} onRetry={reviews.reload} />}
      {meta?.distribution && meta.reviewCount > 0 && (
        <div className="mt-3 space-y-1">
          {[5, 4, 3, 2, 1].map((star) => {
            const count = meta.distribution[star] ?? 0;
            const pct = meta.reviewCount ? Math.round((count / meta.reviewCount) * 100) : 0;
            return (
              <div key={star} className="flex items-center gap-2 text-xs text-slate-600">
                <span className="w-6">{star}★</span>
                <div className="h-2 flex-1 overflow-hidden rounded bg-slate-100">
                  <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
                </div>
                <span className="w-8 text-right">{count}</span>
              </div>
            );
          })}
        </div>
      )}
      {reviews.data?.items.length === 0 && <EmptyState title="No reviews yet" />}
      <ul className="mt-4 divide-y divide-slate-100">
        {(reviews.data?.items ?? []).map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">{r.customer?.name}</span>
              <span className="text-xs text-slate-500">{timeAgo(r.createdAt)}</span>
            </div>
            <Stars value={r.rating} />
            <span className="ml-2 text-xs text-slate-500">{r.service.name}</span>
            {r.comment && <p className="mt-1 text-sm text-slate-700">{r.comment}</p>}
          </li>
        ))}
      </ul>
      <Pagination meta={meta} onPage={setPage} />
    </Card>
  );
}
