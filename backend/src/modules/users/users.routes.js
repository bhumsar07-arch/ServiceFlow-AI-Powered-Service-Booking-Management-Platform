import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { optionalText } from '../../utils/validators.js';
import { toPublicUser } from './users.repository.js';

const router = Router();
router.use(authenticate);

/**
 * Only name and phone can be changed here. Email, role and status are not in
 * the schema, and Zod strips unknown fields, so sending {"role":"ADMIN"} has
 * no effect (protection against mass assignment).
 */
const updateMeSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    // Same rule as registration.
    phone: optionalText(16).refine((v) => v == null || /^\+?[0-9]{7,15}$/.test(v), 'Enter a valid phone number (7 to 15 digits)'),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update');

router.get('/me', (req, res) => {
  sendSuccess(res, toPublicUser(req.user));
});

router.patch('/me', validate({ body: updateMeSchema }), async (req, res) => {
  const [row] = await db.update(users).set(req.validated.body).where(eq(users.id, req.user.id)).returning();
  if (!row) throw AppError.notFound('User not found');
  sendSuccess(res, toPublicUser(row));
});

export default router;
