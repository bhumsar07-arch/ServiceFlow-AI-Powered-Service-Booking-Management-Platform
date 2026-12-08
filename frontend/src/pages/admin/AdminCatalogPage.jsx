import { useState } from 'react';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { adminApi } from '../../services/endpoints.js';
import { Alert, Button, Card, Field, Input, Loading, PageHeader, Select, StatusBadge } from '../../components/ui.jsx';

/**
 * Categories and services. Items are deactivated rather than deleted, because
 * existing bookings still reference them.
 */
export default function AdminCatalogPage() {
  const categories = useAsync(() => adminApi.categories(), []);
  const services = useAsync(() => adminApi.services().then((r) => r.items), []);
  const [newCategory, setNewCategory] = useState('');
  const [newService, setNewService] = useState({ categoryId: '', name: '' });
  const action = useAction();

  const run = async (fn, after) => {
    if (await action.run(fn)) after?.();
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Service catalogue" subtitle="Inactive items are hidden from customers but kept for existing bookings." />
      <Alert>{action.error}</Alert>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold">Categories</h2>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => adminApi.createCategory({ name: newCategory.trim() }), () => {
                setNewCategory('');
                categories.reload();
              });
            }}
          >
            <Input placeholder="New category name" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} />
            <Button type="submit" disabled={newCategory.trim().length < 2}>
              Add
            </Button>
          </form>
          {categories.loading && <Loading />}
          <ul className="mt-4 divide-y divide-slate-100">
            {(categories.data ?? []).map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2 text-sm">
                <span>
                  {c.name} {!c.isActive && <StatusBadge status="INACTIVE" />}
                </span>
                <Button size="sm" variant="ghost" onClick={() => run(() => adminApi.updateCategory(c.id, { isActive: !c.isActive }), () => (categories.reload(), services.reload()))}>
                  {c.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <h2 className="font-semibold">Services</h2>
          <form
            className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => adminApi.createService({ categoryId: newService.categoryId, name: newService.name.trim() }), () => {
                setNewService({ categoryId: newService.categoryId, name: '' });
                services.reload();
              });
            }}
          >
            <Field>
              <Select value={newService.categoryId} onChange={(e) => setNewService({ ...newService, categoryId: e.target.value })} aria-label="Category">
                <option value="">Category…</option>
                {(categories.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Input placeholder="Service name" value={newService.name} onChange={(e) => setNewService({ ...newService, name: e.target.value })} />
            <Button type="submit" disabled={!newService.categoryId || newService.name.trim().length < 2}>
              Add
            </Button>
          </form>
          {services.loading && <Loading />}
          <ul className="mt-4 max-h-[28rem] divide-y divide-slate-100 overflow-y-auto">
            {(services.data ?? []).map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>
                  {s.name} <span className="text-xs text-slate-500">· {s.category.name}</span> {!s.isActive && <StatusBadge status="INACTIVE" />}
                </span>
                <Button size="sm" variant="ghost" onClick={() => run(() => adminApi.updateService(s.id, { isActive: !s.isActive }), services.reload)}>
                  {s.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
