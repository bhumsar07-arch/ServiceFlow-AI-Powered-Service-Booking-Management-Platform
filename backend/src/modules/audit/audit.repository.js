import { db } from '../../db/client.js';
import { auditLogs } from '../../db/schema/index.js';

/**
 * Records a sensitive action (who did what to which record).
 * Pass the transaction as `executor` so the log entry is saved or rolled back
 * together with the change it describes: there is never one without the other.
 */
export async function recordAudit({ actorId, action, entityType, entityId, metadata }, executor = db) {
  await executor.insert(auditLogs).values({ actorId, action, entityType, entityId, metadata });
}
