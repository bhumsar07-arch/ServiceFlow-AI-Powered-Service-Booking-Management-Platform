import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../../middleware/auth.js';
import { aiLimiter } from '../../middleware/rateLimiters.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { idParam } from '../../utils/validators.js';
import * as ai from './ai.service.js';

const router = Router();
router.use(authenticate);

const parseSchema = z.object({ text: z.string().trim().min(5).max(1000) });
const chatSchema = z.object({
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(1000),
});

router.post('/parse-request', authorize('CUSTOMER'), aiLimiter, validate({ body: parseSchema }), async (req, res) => {
  sendSuccess(res, await ai.parseServiceRequest(req.user, req.validated.body));
});

router.post('/assistant/chat', authorize('CUSTOMER'), aiLimiter, validate({ body: chatSchema }), async (req, res) => {
  sendSuccess(res, await ai.assistantChat(req.user, req.validated.body));
});

router.get('/conversations', authorize('CUSTOMER'), async (req, res) => {
  sendSuccess(res, await ai.listConversations(req.user));
});

router.get('/conversations/:id', authorize('CUSTOMER'), validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await ai.getConversation(req.user, req.validated.params.id));
});

router.post('/work-orders/:id/summary', authorize('PROVIDER', 'ADMIN'), aiLimiter, validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await ai.workOrderSummary(req.user, req.validated.params.id));
});

export default router;
