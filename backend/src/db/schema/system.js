import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.js';
import { aiInteractionStatusEnum, messageRoleEnum } from './enums.js';
import { users } from './users.js';

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Free text rather than an enum: new notification types should not need a migration.
    type: varchar('type', { length: 50 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    message: text('message').notNull(),
    // Small structured payload for the UI, e.g. { "bookingId": "…" } to build a link.
    data: jsonb('data'),
    /**
     * Idempotency for background jobs. A job that is retried after it already
     * inserted its notification hits the unique index below and inserts nothing,
     * so a retry can never notify a user twice.
     */
    dedupeKey: varchar('dedupe_key', { length: 150 }),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    // "My unread notifications, newest first."
    index('notifications_user_read_created_idx').on(t.userId, t.isRead, t.createdAt),
    uniqueIndex('notifications_user_dedupe_key_idx').on(t.userId, t.dedupeKey),
  ],
);

/** An AI assistant chat session. */
export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('conversations_user_updated_idx').on(t.userId, t.updatedAt)],
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: messageRoleEnum('role').notNull(),
    content: text('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('messages_conversation_created_idx').on(t.conversationId, t.createdAt)],
);

/** Usage metadata for each LLM call. Stores numbers only, never the prompt or the reply. */
export const aiInteractions = pgTable(
  'ai_interactions',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    feature: varchar('feature', { length: 50 }).notNull(),
    model: varchar('model', { length: 100 }),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    latencyMs: integer('latency_ms'),
    status: aiInteractionStatusEnum('status').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('ai_interactions_feature_created_idx').on(t.feature, t.createdAt)],
);

/** Who did what to which record. Written for sensitive actions such as admin overrides. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    // SET NULL keeps the log entry even if the acting account is later deleted.
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 50 }).notNull(),
    entityId: uuid('entity_id'),
    metadata: jsonb('metadata'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_actor_created_idx').on(t.actorId, t.createdAt),
  ],
);
