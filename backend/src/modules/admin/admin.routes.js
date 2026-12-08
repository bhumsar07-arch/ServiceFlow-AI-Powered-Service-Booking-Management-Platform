import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { USER_ROLES, USER_STATUSES } from '../../db/schema/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { buildMeta, paginationQuery, toOffset } from '../../utils/pagination.js';
import { idParam } from '../../utils/validators.js';
import { recordAudit } from '../audit/audit.repository.js';
import { revokeAllTokensForUser } from '../auth/auth.repository.js';
import { adminAnalyticsRoutes } from '../analytics/analytics.routes.js';
import { adminCatalogRoutes } from '../catalog/catalog.routes.js';
import { adminComplaintRoutes } from '../complaints/complaints.routes.js';
import { adminReviewRoutes } from '../reviews/reviews.routes.js';
import { adminProviderRoutes } from '../providers/providers.routes.js';
import { findUserById, listUsers, toPublicUser, updateUserStatus } from '../users/users.repository.js';

const router = Router();

// Applied once to the whole router: every admin route requires a logged-in ADMIN.
// A new admin route added below cannot accidentally be left unprotected.
router.use(authenticate, authorize('ADMIN'));

// ---------- Users ----------

const listUsersQuery = z.object({
  ...paginationQuery,
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

/** GET /api/v1/admin/users?page=1&limit=20&role=PROVIDER&status=ACTIVE&search=asha */
router.get('/users', validate({ query: listUsersQuery }), async (req, res) => {
  const query = req.validated.query;
  const { rows, total } = await listUsers({ ...query, offset: toOffset(query) });
  sendSuccess(res, rows, { meta: buildMeta(query, total) });
});

const userStatusSchema = z.object({
  status: z.enum(USER_STATUSES),
  reason: z.string().trim().min(5).max(500).optional(),
});

/** PATCH /api/v1/admin/users/:id/status  - suspend or reactivate an account. */
router.patch('/users/:id/status', validate({ params: idParam, body: userStatusSchema }), async (req, res) => {
  const { id } = req.validated.params;
  const { status, reason } = req.validated.body;

  // An administrator locking themselves out could leave the platform with no admin.
  if (id === req.user.id) throw AppError.badRequest('You cannot change the status of your own account.');

  const updated = await db.transaction(async (tx) => {
    const target = await findUserById(id, tx);
    if (!target) throw AppError.notFound('User not found');

    const user = await updateUserStatus(id, status, tx);
    // Suspension must also end existing sessions, not just block future logins.
    if (status === 'SUSPENDED') await revokeAllTokensForUser(id, tx);
    await recordAudit(
      {
        actorId: req.user.id,
        action: status === 'SUSPENDED' ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
        entityType: 'user',
        entityId: id,
        metadata: { previousStatus: target.status, reason: reason ?? null },
      },
      tx,
    );
    return user;
  });

  sendSuccess(res, toPublicUser(updated));
});

// ---------- Catalogue and providers ----------
router.use(adminCatalogRoutes);
router.use(adminProviderRoutes);

// ---------- Reviews, complaints, dashboard, background jobs ----------
router.use(adminReviewRoutes);
router.use(adminComplaintRoutes);
router.use(adminAnalyticsRoutes);

export default router;
