import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAsync.js';
import { authApi } from '../services/endpoints.js';
import { formatDateTime, titleCase } from '../utils/format.js';
import { Alert, Button, Card, Field, Input, PageHeader } from '../components/ui.jsx';

export default function ProfilePage() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [saved, setSaved] = useState(false);
  const action = useAction();

  const save = async (e) => {
    e.preventDefault();
    setSaved(false);
    const updated = await action.run(() => authApi.updateMe({ name: name.trim(), phone: phone.trim() }));
    if (updated) {
      setUser(updated);
      setSaved(true);
    }
  };

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Your account" />
      <Card>
        <dl className="mb-6 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase text-slate-500">Email</dt>
            <dd className="font-medium">{user.email}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-slate-500">Account type</dt>
            <dd className="font-medium">{titleCase(user.role)}</dd>
          </div>
          {user.createdAt && (
            <div>
              <dt className="text-xs uppercase text-slate-500">Member since</dt>
              <dd className="font-medium">{formatDateTime(user.createdAt)}</dd>
            </div>
          )}
        </dl>
        <form className="space-y-4" onSubmit={save}>
          <Field label="Name">
            <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Phone" hint="7 to 15 digits, optionally starting with +. Leave empty to remove.">
            <Input value={phone} maxLength={16} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Alert>{action.error}</Alert>
          {saved && <Alert kind="success">Saved.</Alert>}
          <Button type="submit" busy={action.busy} disabled={name.trim().length < 2}>
            Save changes
          </Button>
        </form>
      </Card>
    </div>
  );
}
