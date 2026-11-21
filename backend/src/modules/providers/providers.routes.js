import { Router } from 'express';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { idParam } from '../../utils/validators.js';
import * as providers from './providers.service.js';
import {
  adminListProvidersQuery,
  approvalDecisionSchema,
  createProfileSchema,
  createProviderServiceSchema,
  createSlotSchema,
  mySlotsQuery,
  publicSlotsQuery,
  searchProvidersQuery,
  updateProfileSchema,
  updateProviderServiceSchema,
} from './providers.validators.js';

const providerOnly = [authenticate, authorize('PROVIDER')];

// ---------- /providers ----------
export const providerRoutes = Router();

// Own profile. These fixed paths are declared before '/:id' so they are not mistaken for an id.
providerRoutes.post('/profile', providerOnly, validate({ body: createProfileSchema }), async (req, res) => {
  sendSuccess(res, await providers.createProfile(req.user, req.validated.body), { status: 201 });
});

providerRoutes.get('/profile', providerOnly, async (req, res) => {
  sendSuccess(res, await providers.getOwnProfile(req.user));
});

providerRoutes.patch('/profile', providerOnly, validate({ body: updateProfileSchema }), async (req, res) => {
  sendSuccess(res, await providers.updateOwnProfile(req.user, req.validated.body));
});

// Public discovery: no login required.
providerRoutes.get('/', validate({ query: searchProvidersQuery }), async (req, res) => {
  const { providers: rows, meta } = await providers.searchProviders(req.validated.query);
  sendSuccess(res, rows, { meta });
});

providerRoutes.get('/:id', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await providers.getPublicProvider(req.validated.params.id));
});

providerRoutes.get('/:id/services', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await providers.listPublicProviderServices(req.validated.params.id));
});

providerRoutes.get('/:id/slots', validate({ params: idParam, query: publicSlotsQuery }), async (req, res) => {
  sendSuccess(res, await providers.listPublicSlots(req.validated.params.id, req.validated.query));
});

// ---------- /provider-services ----------
export const providerServiceRoutes = Router();
providerServiceRoutes.use(providerOnly);

providerServiceRoutes.get('/', async (req, res) => {
  sendSuccess(res, await providers.listOwnServices(req.user));
});

providerServiceRoutes.post('/', validate({ body: createProviderServiceSchema }), async (req, res) => {
  sendSuccess(res, await providers.addOwnService(req.user, req.validated.body), { status: 201 });
});

providerServiceRoutes.patch('/:id', validate({ params: idParam, body: updateProviderServiceSchema }), async (req, res) => {
  sendSuccess(res, await providers.updateOwnService(req.user, req.validated.params.id, req.validated.body));
});

providerServiceRoutes.delete('/:id', validate({ params: idParam }), async (req, res) => {
  await providers.removeOwnService(req.user, req.validated.params.id);
  res.status(204).end();
});

// ---------- /availability ----------
export const availabilityRoutes = Router();
availabilityRoutes.use(providerOnly);

availabilityRoutes.get('/', validate({ query: mySlotsQuery }), async (req, res) => {
  sendSuccess(res, await providers.listOwnSlots(req.user, req.validated.query));
});

availabilityRoutes.post('/', validate({ body: createSlotSchema }), async (req, res) => {
  sendSuccess(res, await providers.createSlot(req.user, req.validated.body), { status: 201 });
});

availabilityRoutes.delete('/:id', validate({ params: idParam }), async (req, res) => {
  await providers.deleteSlot(req.user, req.validated.params.id);
  res.status(204).end();
});

// ---------- /admin/providers (the admin router already enforces the ADMIN role) ----------
export const adminProviderRoutes = Router();

adminProviderRoutes.get('/providers', validate({ query: adminListProvidersQuery }), async (req, res) => {
  const { providers: rows, meta } = await providers.listProfilesForAdmin(req.validated.query);
  sendSuccess(res, rows, { meta });
});

adminProviderRoutes.patch(
  '/providers/:id/approval',
  validate({ params: idParam, body: approvalDecisionSchema }),
  async (req, res) => {
    sendSuccess(res, await providers.decideApproval(req.user, req.validated.params.id, req.validated.body));
  },
);
