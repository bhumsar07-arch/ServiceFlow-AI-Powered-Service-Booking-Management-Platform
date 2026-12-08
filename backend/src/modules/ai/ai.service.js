import { and, asc, desc, eq } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { conversations, messages } from '../../db/schema/index.js';
import { AppError } from '../../utils/AppError.js';
import { listServices } from '../catalog/catalog.repository.js';
import { findBookingDetail } from '../bookings/bookings.repository.js';
import { findProfileByUserId } from '../providers/providers.repository.js';
import { listPublicSlots, searchProviders } from '../providers/providers.service.js';
import { callAi } from './aiClient.js';

/**
 * Orchestration of the AI features. The rule throughout:
 *
 *   The LLM SUGGESTS. Our code DECIDES and ACTS.
 *
 * - The LLM never sees the database and never writes to it.
 * - Every id the LLM returns (service, provider, slot) is checked against the
 *   list WE gave it. Anything else is dropped, so a hallucinated provider can
 *   never reach the user.
 * - Bookings are only created by the normal POST /bookings endpoint, after
 *   the customer presses "Book". The assistant only proposes options.
 */

const MAX_HISTORY = 12;
const OPTIONS_PER_SEARCH = 5;
const SLOTS_PER_OPTION = 3;

async function catalogForPrompt() {
  const { rows } = await listServices({ limit: 500, offset: 0 });
  return rows.map((s) => ({ id: s.id, name: s.name, category: s.categoryName }));
}

const nowContext = () => ({ now: new Date().toISOString(), timezone: env.DISPLAY_TIMEZONE });

// ---------- 1. Natural-language service request ----------

export async function parseServiceRequest(user, { text }) {
  const catalog = await catalogForPrompt();
  const { data, meta } = await callAi('parse-request', '/internal/v1/service-requests/parse', { text, services: catalog, ...nowContext() }, { userId: user.id });

  // Trust nothing: keep the service only if it is one we offered.
  const service = catalog.find((s) => s.id === data.serviceId) ?? null;
  return {
    ...data,
    serviceId: service?.id ?? null,
    serviceName: service?.name ?? null,
    category: service?.category ?? data.category ?? null,
    meta,
  };
}

// ---------- 2. Booking assistant ----------

async function loadConversation(user, conversationId) {
  if (!conversationId) {
    const [row] = await db.insert(conversations).values({ userId: user.id }).returning();
    return { conversation: row, history: [] };
  }
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, user.id)))
    .limit(1);
  if (!row) throw AppError.notFound('Conversation not found');
  const history = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(eq(messages.conversationId, row.id))
    .orderBy(desc(messages.createdAt))
    .limit(MAX_HISTORY);
  return { conversation: row, history: history.reverse() };
}

/** Runs the search the LLM asked for, using the normal search code, and returns real options. */
async function findOptions(search, catalog) {
  const service = catalog.find((s) => s.id === search?.serviceId);
  if (!service) return [];

  const from = search.from ? new Date(search.from) : new Date();
  const to = search.to ? new Date(search.to) : new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return [];

  const { providers } = await searchProviders({
    serviceId: service.id,
    city: typeof search.city === 'string' && search.city.trim() ? search.city.trim().slice(0, 100) : undefined,
    availableFrom: from,
    availableTo: to,
    sort: 'rating',
    page: 1,
    limit: OPTIONS_PER_SEARCH * 2,
  });

  const maxPrice = Number(search.maxPrice) > 0 ? Number(search.maxPrice) : null;
  const options = [];
  for (const provider of providers) {
    if (maxPrice && provider.price > maxPrice) continue;
    const slots = await listPublicSlots(provider.id, { from, to });
    if (slots.length === 0) continue;
    options.push({
      providerId: provider.id,
      businessName: provider.businessName,
      city: provider.city,
      averageRating: provider.averageRating,
      reviewCount: provider.reviewCount,
      experienceYears: provider.experienceYears,
      price: provider.price,
      serviceId: service.id,
      serviceName: service.name,
      slots: slots.slice(0, SLOTS_PER_OPTION).map((s) => ({ slotId: s.id, startTime: s.startTime, endTime: s.endTime })),
    });
    if (options.length >= OPTIONS_PER_SEARCH) break;
  }
  return options;
}

async function saveTurn(conversationId, userText, assistantText) {
  // Rows from one INSERT share the same default timestamp, which would make
  // their order random. Explicit times keep "question, then answer".
  const now = Date.now();
  await db.insert(messages).values([
    { conversationId, role: 'USER', content: userText, createdAt: new Date(now) },
    { conversationId, role: 'ASSISTANT', content: assistantText, createdAt: new Date(now + 1) },
  ]);
  await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
}

/**
 * One assistant turn, in two LLM steps:
 *  1. PLAN: the LLM reads the chat and either asks a clarifying question or
 *     returns structured search criteria (a "tool call").
 *  2. Our code runs the search against the real database.
 *  3. RECOMMEND: the LLM sees only those real options and explains which fit.
 */
export async function assistantChat(user, { conversationId, message }) {
  const { conversation, history } = await loadConversation(user, conversationId);
  const catalog = await catalogForPrompt();
  const chat = [...history.map((m) => ({ role: m.role === 'USER' ? 'user' : 'assistant', content: m.content })), { role: 'user', content: message }];

  const plan = await callAi('assistant-plan', '/internal/v1/assistant/plan', { messages: chat, services: catalog, ...nowContext() }, { userId: user.id });

  let reply = plan.data.reply;
  let recommendations = [];
  let search = null;

  if (plan.data.action === 'search' && plan.data.search) {
    search = plan.data.search;
    const options = await findOptions(search, catalog);
    if (options.length === 0) {
      reply = `${plan.data.reply ? `${plan.data.reply} ` : ''}I could not find any available providers for that. Try different dates, another city, or a higher budget.`.trim();
    } else {
      const recommend = await callAi('assistant-recommend', '/internal/v1/assistant/recommend', { messages: chat, options, ...nowContext() }, { userId: user.id });
      reply = recommend.data.reply;
      // Keep only picks that match a real option AND one of its real slots.
      recommendations = (recommend.data.recommendations ?? [])
        .map((pick) => {
          const option = options.find((o) => o.providerId === pick.providerId);
          if (!option) return null;
          const slot = option.slots.find((s) => s.slotId === pick.slotId) ?? option.slots[0];
          return { ...option, suggestedSlot: slot, reason: String(pick.reason ?? '').slice(0, 300) };
        })
        .filter(Boolean);
      // If the LLM picked nothing valid, still show the real options.
      if (recommendations.length === 0) recommendations = options.map((o) => ({ ...o, suggestedSlot: o.slots[0], reason: null }));
    }
  }

  reply = String(reply ?? '').trim() || 'Could you tell me a bit more about what you need?';
  await saveTurn(conversation.id, message, reply);
  return { conversationId: conversation.id, reply, action: plan.data.action, search, recommendations };
}

export async function listConversations(user) {
  return db
    .select({ id: conversations.id, createdAt: conversations.createdAt, updatedAt: conversations.updatedAt })
    .from(conversations)
    .where(eq(conversations.userId, user.id))
    .orderBy(desc(conversations.updatedAt))
    .limit(20);
}

export async function getConversation(user, id) {
  const [row] = await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, user.id))).limit(1);
  if (!row) throw AppError.notFound('Conversation not found');
  const rows = await db
    .select({ id: messages.id, role: messages.role, content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt), asc(messages.id));
  return { id: row.id, createdAt: row.createdAt, messages: rows };
}

// ---------- 3. Work-order summary for the provider ----------

export async function workOrderSummary(user, bookingId) {
  const booking = await findBookingDetail(bookingId);
  let allowed = false;
  if (booking && user.role === 'ADMIN') allowed = true;
  if (booking && user.role === 'PROVIDER') {
    const profile = await findProfileByUserId(user.id);
    allowed = Boolean(profile && profile.id === booking.providerId);
  }
  if (!allowed) throw AppError.notFound('Booking not found');

  const { data, meta } = await callAi(
    'work-order-summary',
    '/internal/v1/work-orders/summarize',
    {
      serviceName: booking.serviceName,
      description: booking.description ?? '',
      scheduledStart: booking.scheduledStart.toISOString(),
      timezone: env.DISPLAY_TIMEZONE,
    },
    { userId: user.id },
  );
  return { ...data, bookingId, meta };
}
