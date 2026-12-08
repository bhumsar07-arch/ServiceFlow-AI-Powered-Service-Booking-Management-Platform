import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router-dom';
import { HOME_BY_ROLE, useAuth } from '../../context/AuthContext.jsx';
import { getErrorMessage } from '../../services/api.js';
import { Alert, Button, Card, Field, Input } from '../../components/ui.jsx';

// Mirrors the server's rules so users get instant feedback. The server still validates everything.
const schema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.email('Enter a valid email address'),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[0-9]{7,15})?$/, 'Enter 7 to 15 digits, optionally starting with +')
    .optional(),
  password: z
    .string()
    .min(8, 'At least 8 characters')
    .max(72, 'At most 72 characters')
    .regex(/[A-Za-z]/, 'Must contain a letter')
    .regex(/[0-9]/, 'Must contain a number'),
  role: z.enum(['CUSTOMER', 'PROVIDER']),
});

export default function RegisterPage() {
  const { register: signUp } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState, watch } = useForm({ resolver: zodResolver(schema), defaultValues: { role: 'CUSTOMER' } });
  const role = watch('role');

  const onSubmit = async ({ phone, ...values }) => {
    setError(null);
    try {
      const user = await signUp({ ...values, ...(phone ? { phone } : {}) });
      navigate(user.role === 'PROVIDER' ? '/provider/profile' : HOME_BY_ROLE[user.role], { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <Card className="p-8">
        <h1 className="text-2xl font-semibold">Create your account</h1>
        <form className="mt-6 space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          <Alert>{error}</Alert>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Account type">
            {[
              ['CUSTOMER', 'I need a service'],
              ['PROVIDER', 'I offer services'],
            ].map(([value, label]) => (
              <label key={value} className={`cursor-pointer rounded-lg border p-3 text-center text-sm ${role === value ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-300'}`}>
                <input type="radio" value={value} className="sr-only" {...register('role')} />
                {label}
              </label>
            ))}
          </div>
          <Field label="Full name" error={formState.errors.name?.message}>
            <Input autoComplete="name" {...register('name')} />
          </Field>
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" autoComplete="email" {...register('email')} />
          </Field>
          <Field label="Phone (optional)" error={formState.errors.phone?.message}>
            <Input type="tel" autoComplete="tel" placeholder="+919876543210" {...register('phone')} />
          </Field>
          <Field label="Password" error={formState.errors.password?.message} hint="At least 8 characters, with a letter and a number.">
            <Input type="password" autoComplete="new-password" {...register('password')} />
          </Field>
          <Button type="submit" className="w-full" busy={formState.isSubmitting}>
            Create account
          </Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          Already registered?{' '}
          <Link to="/login" className="font-medium text-brand-700">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  );
}
