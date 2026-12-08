import { useState } from 'react';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { catalogApi, providerApi } from '../../services/endpoints.js';
import { formatMoney } from '../../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select } from '../../components/ui.jsx';

export default function ProviderServicesPage() {
  const mine = useAsync(() => providerApi.myServices(), []);
  const catalog = useAsync(() => catalogApi.services({ limit: 100 }).then((r) => r.items), []);
  const [form, setForm] = useState({ serviceId: '', price: '', estimatedDurationMinutes: '60' });
  const add = useAction();
  const row = useAction();
  const [editing, setEditing] = useState(null);

  const offered = new Set((mine.data ?? []).map((s) => s.service.id));
  const available = (catalog.data ?? []).filter((s) => !offered.has(s.id));

  const submit = async (e) => {
    e.preventDefault();
    const created = await add.run(() => providerApi.addService({ serviceId: form.serviceId, price: Number(form.price), estimatedDurationMinutes: Number(form.estimatedDurationMinutes) }));
    if (created) {
      setForm({ serviceId: '', price: '', estimatedDurationMinutes: '60' });
      mine.reload();
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Your services and prices" subtitle="Customers can only book services you list here." />
      <Card>
        <form className="grid items-end gap-3 md:grid-cols-4" onSubmit={submit}>
          <Field label="Service">
            <Select value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
              <option value="">Choose…</option>
              {available.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.category.name} · {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Price (₹)">
            <Input type="number" min="1" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </Field>
          <Field label="Duration (minutes)">
            <Input type="number" min="15" max="480" step="15" value={form.estimatedDurationMinutes} onChange={(e) => setForm({ ...form, estimatedDurationMinutes: e.target.value })} />
          </Field>
          <Button type="submit" busy={add.busy} disabled={!form.serviceId || !form.price}>
            Add service
          </Button>
        </form>
        <div className="mt-3">
          <Alert>{add.error}</Alert>
        </div>
      </Card>

      {mine.loading && <Loading />}
      {mine.error && <ErrorState message={mine.error} onRetry={mine.reload} />}
      {mine.data?.length === 0 && <EmptyState title="No services yet" message="Add your first service above." />}
      {mine.data?.length > 0 && (
        <Card className="p-0">
          <Alert>{row.error}</Alert>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Service</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {mine.data.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <td className="px-4 py-3">
                    {s.service.name}
                    <span className="block text-xs text-slate-500">{s.category.name}</span>
                  </td>
                  {editing?.id === s.id ? (
                    <>
                      <td className="px-4 py-3">
                        <Input type="number" className="w-28" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} />
                      </td>
                      <td className="px-4 py-3">
                        <Input type="number" className="w-24" value={editing.estimatedDurationMinutes} onChange={(e) => setEditing({ ...editing, estimatedDurationMinutes: e.target.value })} />
                      </td>
                      <td className="space-x-2 px-4 py-3 text-right">
                        <Button
                          size="sm"
                          busy={row.busy}
                          onClick={async () => {
                            if (await row.run(() => providerApi.updateService(s.id, { price: Number(editing.price), estimatedDurationMinutes: Number(editing.estimatedDurationMinutes) }))) {
                              setEditing(null);
                              mine.reload();
                            }
                          }}
                        >
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                          Cancel
                        </Button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-4 py-3">{formatMoney(s.price)}</td>
                      <td className="px-4 py-3">{s.estimatedDurationMinutes} min</td>
                      <td className="space-x-2 px-4 py-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => setEditing({ id: s.id, price: String(s.price), estimatedDurationMinutes: String(s.estimatedDurationMinutes) })}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (window.confirm(`Stop offering ${s.service.name}?`) && (await row.run(() => providerApi.removeService(s.id)))) mine.reload();
                          }}
                        >
                          Remove
                        </Button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
