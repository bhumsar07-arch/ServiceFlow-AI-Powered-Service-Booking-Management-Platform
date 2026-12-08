import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAsync } from '../../hooks/useAsync.js';
import { getErrorCode, getErrorMessage } from '../../services/api.js';
import { providerApi } from '../../services/endpoints.js';
import { Alert, Button, Card, Field, Input, Loading, PageHeader, StatusBadge, Textarea } from '../../components/ui.jsx';

const schema = z.object({
  businessName: z.string().trim().min(2, 'At least 2 characters').max(150),
  city: z.string().trim().min(2, 'At least 2 characters').max(100),
  serviceArea: z.string().trim().max(255).optional(),
  experienceYears: z.coerce.number().int().min(0).max(70),
  description: z.string().trim().max(2000).optional(),
});

export default function ProviderProfilePage() {
  // A provider without a profile gets 409 here; that simply means "create one".
  const profile = useAsync(() => providerApi.myProfile().catch((err) => (getErrorCode(err) === 'CONFLICT' ? null : Promise.reject(err))), []);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const { register, handleSubmit, reset, formState } = useForm({ resolver: zodResolver(schema), defaultValues: { experienceYears: 0 } });

  useEffect(() => {
    if (profile.data) {
      const { businessName, city, serviceArea, experienceYears, description } = profile.data;
      reset({ businessName, city, serviceArea: serviceArea ?? '', experienceYears, description: description ?? '' });
    }
  }, [profile.data, reset]);

  if (profile.loading) return <Loading />;
  const existing = profile.data;

  const onSubmit = async (values) => {
    setError(null);
    setMessage(null);
    try {
      const saved = existing ? await providerApi.updateProfile(values) : await providerApi.createProfile(values);
      profile.setData(saved);
      setMessage(existing ? 'Profile updated.' : 'Profile created. An administrator will review it before customers can see you.');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={existing ? 'Business profile' : 'Create your business profile'} actions={existing && <StatusBadge status={existing.approvalStatus} />} />
      {profile.error && <Alert>{profile.error}</Alert>}
      <Card>
        <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          <Field label="Business name" error={formState.errors.businessName?.message}>
            <Input {...register('businessName')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="City" error={formState.errors.city?.message}>
              <Input {...register('city')} />
            </Field>
            <Field label="Years of experience" error={formState.errors.experienceYears?.message}>
              <Input type="number" min={0} max={70} {...register('experienceYears')} />
            </Field>
          </div>
          <Field label="Areas you serve" hint="e.g. Kothrud, Baner, Aundh">
            <Input {...register('serviceArea')} />
          </Field>
          <Field label="About your business" error={formState.errors.description?.message}>
            <Textarea rows={5} {...register('description')} />
          </Field>
          <Alert>{error}</Alert>
          <Alert kind="success">{message}</Alert>
          <Button type="submit" busy={formState.isSubmitting}>
            {existing ? 'Save changes' : 'Create profile'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
