import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { db } from '../../db/client.js';
import { aiInteractions } from '../../db/schema/index.js';

/**
 * The ONLY place the backend talks to the Python AI service.
 *
 * - Authenticates with a shared secret header (the AI service is internal and
 *   must never be called directly by browsers).
 * - Enforces a timeout, so a slow LLM never holds a request forever.
 * - Turns every failure into a clear AppError the frontend can show.
 * - Logs usage numbers (model, tokens, latency) to ai_interactions. Prompts
 *   and replies are NOT stored there.
 *
 * The transport (how bytes are sent) is injectable so tests can replace the
 * AI service with a fake and never make network calls.
 */

async function fetchTransport(path, body, { timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Api-Key': env.AI_SERVICE_API_KEY },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    return { status: response.status, body: payload };
  } finally {
    clearTimeout(timer);
  }
}

let transport = fetchTransport;

/** Test hook: replace the transport. Call with no argument to restore the real one. */
export function setAiTransport(fake) {
  transport = fake ?? fetchTransport;
}

function mapFailure(status, body) {
  const code = body?.detail?.code ?? body?.error?.code;
  if (status === 503 && code === 'LLM_NOT_CONFIGURED') {
    return new AppError(503, 'AI_NOT_CONFIGURED', 'AI features are not configured on this server yet.');
  }
  if (status === 504) return new AppError(504, 'AI_TIMEOUT', 'The AI assistant took too long to answer. Please try again.');
  if (status === 422) return new AppError(502, 'AI_BAD_REQUEST', 'The AI service rejected the request.');
  return new AppError(502, 'AI_FAILED', 'The AI assistant could not answer right now. Please try again.');
}

async function logInteraction(values) {
  try {
    await db.insert(aiInteractions).values(values);
  } catch (err) {
    logger.warn({ err: err.message }, 'Could not record AI interaction');
  }
}

/**
 * Calls one AI endpoint. `feature` names it for usage logs; `userId` may be
 * null for background jobs. Returns `{ data, meta }`.
 */
export async function callAi(feature, path, body, { userId = null, timeoutMs = env.AI_REQUEST_TIMEOUT_MS } = {}) {
  const started = Date.now();
  let result;
  try {
    result = await transport(path, body, { timeoutMs });
  } catch (err) {
    const latencyMs = Date.now() - started;
    await logInteraction({ userId, feature, status: 'ERROR', latencyMs });
    if (err.name === 'AbortError') {
      throw new AppError(504, 'AI_TIMEOUT', 'The AI assistant took too long to answer. Please try again.');
    }
    logger.warn({ feature, err: err.message }, 'AI service unreachable');
    throw new AppError(503, 'AI_UNAVAILABLE', 'The AI service is not reachable right now. Please try again later.');
  }

  const latencyMs = Date.now() - started;
  if (result.status < 200 || result.status >= 300 || !result.body?.data) {
    await logInteraction({ userId, feature, status: 'ERROR', latencyMs });
    throw mapFailure(result.status, result.body);
  }

  const meta = result.body.meta ?? {};
  await logInteraction({
    userId,
    feature,
    status: 'SUCCESS',
    model: meta.model ?? null,
    inputTokens: meta.inputTokens ?? null,
    outputTokens: meta.outputTokens ?? null,
    latencyMs,
  });
  return { data: result.body.data, meta: { ...meta, latencyMs } };
}
