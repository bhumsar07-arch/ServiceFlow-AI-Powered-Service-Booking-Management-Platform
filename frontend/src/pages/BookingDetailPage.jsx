import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';
import { useAction, useAsync } from '../hooks/useAsync.js';
import { aiApi, bookingApi, complaintApi, reviewApi } from '../services/endpoints.js';
import { formatDateTime, formatMoney, titleCase } from '../utils/format.js';
import { AiBadge, Alert, Button, Card, ErrorState, Field, Input, Loading, Modal, Stars, StatusBadge, Textarea } from '../components/ui.jsx';

/**
 * Mirror of the server's state machine, used ONLY to decide which buttons to
 * show. The server re-checks every move, so a tampered button achieves nothing.
 */
const MOVES = {
  PENDING: [
    { to: 'CONFIRMED', label: 'Accept', roles: ['PROVIDER', 'ADMIN'] },
    { to: 'REJECTED', label: 'Decline', roles: ['PROVIDER', 'ADMIN'], needsNote: true, variant: 'secondary' },
    { to: 'CANCELLED', label: 'Cancel request', roles: ['CUSTOMER', 'ADMIN'], needsNote: true, variant: 'danger' },
  ],
  CONFIRMED: [
    { to: 'IN_PROGRESS', label: 'Start job', roles: ['PROVIDER', 'ADMIN'] },
    { to: 'CANCELLED', label: 'Cancel booking', roles: ['CUSTOMER', 'PROVIDER', 'ADMIN'], needsNote: true, variant: 'danger' },
  ],
  IN_PROGRESS: [{ to: 'COMPLETED', label: 'Mark completed', roles: ['PROVIDER', 'ADMIN'] }],
};

export default function BookingDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const location = useLocation();
  const { version } = useNotifications();
  const booking = useAsync(() => bookingApi.get(id), [id, version]);
  const [pendingMove, setPendingMove] = useState(null);
  const [note, setNote] = useState('');
  const move = useAction();

  if (booking.loading && !booking.data) return <Loading />;
  if (booking.error) return <ErrorState message={booking.error} onRetry={booking.reload} />;
  const b = booking.data;
  const moves = (MOVES[b.status] ?? []).filter((m) => m.roles.includes(user.role));

  const doMove = async (m, text) => {
    const updated = await move.run(() =>
      m.to === 'CANCELLED' ? bookingApi.cancel(b.id, text || undefined) : bookingApi.setStatus(b.id, m.to, text || undefined),
    );
    if (updated) {
      booking.setData(updated);
      setPendingMove(null);
      setNote('');
    }
  };

  return (
    <div className="space-y-6">
      {location.state?.justBooked && <Alert kind="success">Booking requested. The provider will confirm it soon, and you will get a notification.</Alert>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/bookings" className="text-sm text-brand-700">
            ← All bookings
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">{b.service.name}</h1>
          <p className="text-sm text-slate-600">{formatDateTime(b.scheduledStart)}</p>
        </div>
        <StatusBadge status={b.status} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <Item label="Provider" value={<Link to={`/providers/${b.provider.id}`} className="text-brand-700">{b.provider.businessName}</Link>} />
              <Item label="Customer" value={`${b.customer.name}${b.customer.phone && user.role !== 'CUSTOMER' ? ` · ${b.customer.phone}` : ''}`} />
              <Item label="Time" value={`${formatDateTime(b.scheduledStart)} – ${new Date(b.scheduledEnd).toLocaleTimeString([], { timeStyle: 'short' })}`} />
              <Item label="Agreed price" value={formatMoney(b.price)} />
            </dl>
            {b.description && (
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                <p className="text-xs font-medium uppercase text-slate-500">Job description</p>
                <p className="mt-1 whitespace-pre-line">{b.description}</p>
              </div>
            )}
            {moves.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                {moves.map((m) => (
                  <Button key={m.to} variant={m.variant ?? 'primary'} busy={move.busy && !pendingMove} onClick={() => (m.needsNote ? setPendingMove(m) : doMove(m))}>
                    {m.label}
                  </Button>
                ))}
              </div>
            )}
            <div className="mt-3">
              <Alert>{!pendingMove && move.error}</Alert>
            </div>
          </Card>

          {user.role === 'PROVIDER' && ['PENDING', 'CONFIRMED', 'IN_PROGRESS'].includes(b.status) && <WorkOrder bookingId={b.id} />}
          {user.role === 'CUSTOMER' && b.status === 'COMPLETED' && !b.review && <ReviewForm bookingId={b.id} onDone={booking.reload} />}
          {b.review && <ReviewCard review={b.review} showAnalysis={user.role !== 'CUSTOMER'} />}
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="font-semibold">History</h2>
            <ol className="mt-3 space-y-3 border-l border-slate-200 pl-4 text-sm">
              {b.events.map((e) => (
                <li key={e.id}>
                  <p className="font-medium">{titleCase(e.newStatus)}</p>
                  <p className="text-xs text-slate-500">
                    {formatDateTime(e.createdAt)}
                    {e.changedBy ? ` · ${e.changedBy.name} (${e.changedBy.role.toLowerCase()})` : ''}
                  </p>
                  {e.note && <p className="mt-0.5 text-slate-600">“{e.note}”</p>}
                </li>
              ))}
            </ol>
          </Card>
          {user.role !== 'ADMIN' && <ComplaintBox bookingId={b.id} />}
        </div>
      </div>

      {pendingMove && (
        <Modal title={pendingMove.label} onClose={() => setPendingMove(null)}>
          <Field label={pendingMove.to === 'REJECTED' ? 'Reason (shown to the customer)' : 'Reason (optional)'}>
            <Textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="mt-3">
            <Alert>{move.error}</Alert>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPendingMove(null)}>
              Back
            </Button>
            <Button variant={pendingMove.variant === 'danger' ? 'danger' : 'primary'} busy={move.busy} onClick={() => doMove(pendingMove, note.trim())}>
              Confirm
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Item({ label, value }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-medium text-slate-800">{value}</dd>
    </div>
  );
}

function WorkOrder({ bookingId }) {
  const [summary, setSummary] = useState(null);
  const action = useAction();
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold">
          Job brief <AiBadge />
        </h2>
        <Button size="sm" variant="secondary" busy={action.busy} onClick={async () => setSummary((await action.run(() => aiApi.workOrder(bookingId))) ?? summary)}>
          {summary ? 'Regenerate' : 'Prepare brief'}
        </Button>
      </div>
      <Alert>{action.error}</Alert>
      {!summary && !action.error && <p className="mt-2 text-sm text-slate-500">Get a short checklist from the customer’s description: likely tasks, materials and questions to ask.</p>}
      {summary && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="font-medium">{summary.title}</p>
          <p className="text-slate-700">{summary.summary}</p>
          <List title="Possible tasks" items={summary.likelyTasks} />
          <List title="Tools and materials" items={summary.toolsAndMaterials} />
          <List title="Ask the customer" items={summary.questionsForCustomer} />
          {summary.safetyNotes?.length > 0 && <Alert kind="warning">{summary.safetyNotes.join(' ')}</Alert>}
          <p className="text-xs text-slate-500">AI-generated from the booking description. It is a starting point, not a diagnosis.</p>
        </div>
      )}
    </Card>
  );
}

function List({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="text-xs font-medium uppercase text-slate-500">{title}</p>
      <ul className="mt-1 list-disc pl-5 text-slate-700">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

function ReviewForm({ bookingId, onDone }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const action = useAction();
  return (
    <Card>
      <h2 className="font-semibold">How did it go?</h2>
      <div className="mt-3 flex gap-1" role="radiogroup" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={`${n} stars`} onClick={() => setRating(n)} className={`text-3xl ${n <= rating ? 'text-amber-500' : 'text-slate-300'}`}>
            ★
          </button>
        ))}
      </div>
      <Textarea className="mt-3" rows={3} maxLength={2000} placeholder="Tell other customers about the service (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="mt-3">
        <Alert>{action.error}</Alert>
      </div>
      <Button className="mt-3" disabled={!rating} busy={action.busy} onClick={async () => (await action.run(() => reviewApi.create({ bookingId, rating, comment }))) && onDone()}>
        Submit review
      </Button>
    </Card>
  );
}

function ReviewCard({ review, showAnalysis }) {
  return (
    <Card>
      <h2 className="font-semibold">Review</h2>
      <Stars value={review.rating} size="text-lg" />
      {review.comment && <p className="mt-2 text-sm text-slate-700">{review.comment}</p>}
      {showAnalysis && review.analysis && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <AiBadge /> <StatusBadge status={review.analysis.sentiment} />
          {review.analysis.categories.map((c) => (
            <span key={c} className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
              {titleCase(c)}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}

function ComplaintBox({ bookingId }) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [done, setDone] = useState(false);
  const action = useAction();

  if (done) return <Alert kind="success">Complaint submitted. An administrator will review it; track it under Complaints.</Alert>;
  return (
    <Card>
      <h2 className="font-semibold">Problem with this booking?</h2>
      {!open ? (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setOpen(true)}>
          Raise a complaint
        </Button>
      ) : (
        <div className="mt-3 space-y-3">
          <Field label="Subject" hint="5–150 characters">
            <Input maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="What happened?" hint="At least 20 characters">
            <Textarea rows={4} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Alert>{action.error}</Alert>
          <Button
            busy={action.busy}
            disabled={subject.trim().length < 5 || description.trim().length < 20}
            onClick={async () => (await action.run(() => complaintApi.create({ bookingId, subject, description }))) && setDone(true)}
          >
            Submit complaint
          </Button>
        </div>
      )}
    </Card>
  );
}
