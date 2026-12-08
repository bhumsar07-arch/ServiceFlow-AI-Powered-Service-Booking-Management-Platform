import { Router } from 'express';
import { z } from 'zod';
import { COMPLAINT_STATUSES } from '../../db/schema/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { paginationQuery } from '../../utils/pagination.js';
import { idParam, optionalText } from '../../utils/validators.js';
import * as complaints from './complaints.service.js';

const createSchema = z.object({
  bookingId: z.uuid(),
  subject: z.string().trim().min(5).max(150),
  description: z.string().trim().min(20).max(4000),
});

const listQuery = z.object({ ...paginationQuery, status: z.enum(COMPLAINT_STATUSES).optional() });

// ---------- /complaints ----------
export const complaintRoutes = Router();
complaintRoutes.use(authenticate);

complaintRoutes.post('/', authorize('CUSTOMER', 'PROVIDER'), validate({ body: createSchema }), async (req, res) => {
  sendSuccess(res, await complaints.createComplaint(req.user, req.validated.body), { status: 201 });
});

complaintRoutes.get('/', validate({ query: listQuery }), async (req, res) => {
  const { complaints: rows, meta } = await complaints.listComplaints(req.user, req.validated.query);
  sendSuccess(res, rows, { meta });
});

complaintRoutes.get('/:id', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await complaints.getComplaint(req.user, req.validated.params.id));
});

// ---------- /admin/complaints ----------
export const adminComplaintRoutes = Router();

const updateSchema = z.object({
  status: z.enum(['IN_REVIEW', 'RESOLVED', 'DISMISSED']),
  resolution: optionalText(2000),
});

adminComplaintRoutes.get('/complaints', validate({ query: listQuery }), async (req, res) => {
  const { complaints: rows, meta } = await complaints.listComplaints(req.user, req.validated.query);
  sendSuccess(res, rows, { meta });
});

adminComplaintRoutes.patch('/complaints/:id', validate({ params: idParam, body: updateSchema }), async (req, res) => {
  sendSuccess(res, await complaints.updateComplaint(req.user, req.validated.params.id, req.validated.body));
});
