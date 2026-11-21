import { z } from 'zod';

const email = z
  .string()
  .trim()
  .toLowerCase() // stored lower-case so A@x.com and a@x.com are one account
  .max(254)
  .pipe(z.email('Enter a valid email address'));

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  // bcrypt silently ignores everything after 72 bytes, so longer passwords are refused
  // rather than being quietly truncated.
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email,
  password,
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{7,15}$/, 'Enter a valid phone number (7 to 15 digits)')
    .optional(),
  // ADMIN is deliberately absent. Nobody can make themselves an administrator
  // through the API; admin accounts are created by the seed script.
  role: z.enum(['CUSTOMER', 'PROVIDER']).default('CUSTOMER'),
});

export const loginSchema = z.object({
  email,
  // No strength rules at login: they would only tell an attacker what our password policy is.
  password: z.string().min(1, 'Password is required').max(72),
});
