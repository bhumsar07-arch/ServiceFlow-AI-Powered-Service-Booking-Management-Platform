import { useMemo, useState } from 'react';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { getErrorMessage } from '../../services/api.js';
import { providerApi } from '../../services/endpoints.js';
import { formatDay, formatTime, groupByDay, todayInput } from '../../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, StatusBadge } from '../../components/ui.jsx';

/**
 * Providers open time slots. A quick form creates several equal slots in one
 * go (e.g. 10:00–14:00 in 1-hour blocks). The server refuses overlapping
 * slots with a database constraint, and we report each failure.
 */
export default function ProviderAvailabilityPage() {
  const slots = useAsync(() => providerApi.mySlots(), []);
  const [form, setForm] = useState({ date: todayInput(1), start: '10:00', end: '14:00', length: '60' });
  const [result, setResult] = useState(null);
  const create = useAction();
  const remove = useAction();
  const days = useMemo(() => groupByDay(slots.data ?? []), [slots.data]);

  const plan = useMemo(() => {
    const out = [];
    const start = new Date(`${form.date}T${form.start}`);
    const end = new Date(`${form.date}T${form.end}`);
    const step = Number(form.length) * 60_000;
    if (!(step > 0) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return out;
    for (let t = start.getTime(); t + step <= end.getTime() && out.length < 24; t += step) {
      out.push({ startTime: new Date(t).toISOString(), endTime: new Date(t + step).toISOString() });
    }
    return out;
  }, [form]);

  const submit = (e) => {
    e.preventDefault();
    setResult(null);
    create.run(async () => {
      let created = 0;
      const failures = [];
      for (const slot of plan) {
        try {
          await providerApi.addSlot(slot);
          created += 1;
        } catch (err) {
          failures.push(`${formatTime(slot.startTime)}: ${getErrorMessage(err)}`);
        }
      }
      setResult({ created, failures });
      slots.reload();
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Availability" subtitle="Open times that customers can book. Times are in your local timezone." />
      <Card>
        <form className="grid items-end gap-3 md:grid-cols-5" onSubmit={submit}>
          <Field label="Date">
            <Input type="date" min={todayInput()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </Field>
          <Field label="From">
            <Input type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
          </Field>
          <Field label="Until">
            <Input type="time" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
          </Field>
          <Field label="Slot length (min)">
            <Input type="number" min="15" max="480" step="15" value={form.length} onChange={(e) => setForm({ ...form, length: e.target.value })} />
          </Field>
          <Button type="submit" busy={create.busy} disabled={plan.length === 0}>
            Add {plan.length} slot{plan.length === 1 ? '' : 's'}
          </Button>
        </form>
        {result && (
          <div className="mt-3 space-y-2">
            {result.created > 0 && <Alert kind="success">Added {result.created} slot(s).</Alert>}
            {result.failures.length > 0 && <Alert>{result.failures.join(' · ')}</Alert>}
          </div>
        )}
      </Card>

      {slots.loading && <Loading />}
      {slots.error && <ErrorState message={slots.error} onRetry={slots.reload} />}
      {slots.data?.length === 0 && <EmptyState title="No upcoming slots" message="Add some times above so customers can book you." />}
      <Alert>{remove.error}</Alert>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {days.map(({ day, items }) => (
          <Card key={day}>
            <p className="font-medium">{formatDay(items[0].startTime)}</p>
            <ul className="mt-2 space-y-1.5">
              {items.map((s) => (
                <li key={s.id} className="flex items-center justify-between text-sm">
                  <span>
                    {formatTime(s.startTime)} – {formatTime(s.endTime)}
                  </span>
                  <span className="flex items-center gap-2">
                    <StatusBadge status={s.status} />
                    {s.status === 'AVAILABLE' && (
                      <button className="text-xs text-red-600 hover:underline" onClick={async () => (await remove.run(() => providerApi.removeSlot(s.id))) && slots.reload()}>
                        Remove
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
