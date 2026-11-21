import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { idParam } from '../../utils/validators.js';
import * as catalog from './catalog.service.js';
import {
  adminListServicesQuery,
  categoryServicesQuery,
  createCategorySchema,
  createServiceSchema,
  listServicesQuery,
  updateCategorySchema,
  updateServiceSchema,
} from './catalog.validators.js';

/**
 * Public, read-only catalogue. No login is needed to browse what the
 * platform offers. Only active categories and services are returned.
 */
export const categoryRoutes = Router();
export const serviceRoutes = Router();

categoryRoutes.get('/', async (_req, res) => {
  sendSuccess(res, await catalog.listCategories());
});

categoryRoutes.get('/:id/services', validate({ params: idParam, query: categoryServicesQuery }), async (req, res) => {
  const { services, meta } = await catalog.listServicesInCategory(req.validated.params.id, req.validated.query);
  sendSuccess(res, services, { meta });
});

serviceRoutes.get('/', validate({ query: listServicesQuery }), async (req, res) => {
  const { services, meta } = await catalog.listServices(req.validated.query);
  sendSuccess(res, services, { meta });
});

serviceRoutes.get('/:id', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await catalog.getService(req.validated.params.id));
});

/**
 * Catalogue management. Mounted under /admin, whose router already requires
 * an ADMIN session, so these handlers need no auth middleware of their own.
 */
export const adminCatalogRoutes = Router();

adminCatalogRoutes.get('/categories', async (_req, res) => {
  sendSuccess(res, await catalog.listCategories({ includeInactive: true }));
});

adminCatalogRoutes.post('/categories', validate({ body: createCategorySchema }), async (req, res) => {
  sendSuccess(res, await catalog.createCategory(req.validated.body), { status: 201 });
});

adminCatalogRoutes.patch('/categories/:id', validate({ params: idParam, body: updateCategorySchema }), async (req, res) => {
  sendSuccess(res, await catalog.updateCategory(req.validated.params.id, req.validated.body));
});

adminCatalogRoutes.delete('/categories/:id', validate({ params: idParam }), async (req, res) => {
  await catalog.deleteCategory(req.validated.params.id);
  res.status(204).end();
});

adminCatalogRoutes.get('/services', validate({ query: adminListServicesQuery }), async (req, res) => {
  const { services, meta } = await catalog.listServices(req.validated.query, { includeInactive: true });
  sendSuccess(res, services, { meta });
});

adminCatalogRoutes.post('/services', validate({ body: createServiceSchema }), async (req, res) => {
  sendSuccess(res, await catalog.createService(req.validated.body), { status: 201 });
});

adminCatalogRoutes.patch('/services/:id', validate({ params: idParam, body: updateServiceSchema }), async (req, res) => {
  sendSuccess(res, await catalog.updateService(req.validated.params.id, req.validated.body));
});

adminCatalogRoutes.delete('/services/:id', validate({ params: idParam }), async (req, res) => {
  await catalog.deleteService(req.validated.params.id);
  res.status(204).end();
});
