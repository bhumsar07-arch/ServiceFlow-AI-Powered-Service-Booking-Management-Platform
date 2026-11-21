/**
 * PostgreSQL reports constraint failures with fixed error codes.
 * Drizzle wraps the driver error, so the code may sit on `err.cause`.
 */
const UNIQUE_VIOLATION = '23505';
const EXCLUSION_VIOLATION = '23P01';
const FOREIGN_KEY_VIOLATION = '23503';

/** True when a DELETE was refused because other rows still reference the record, or an INSERT referenced a missing one. */
export function isForeignKeyViolation(err) {
  return pgError(err)?.code === FOREIGN_KEY_VIOLATION;
}

function pgError(err) {
  return err?.cause?.code ? err.cause : err;
}
/** True when an INSERT/UPDATE broke a unique constraint or unique index (optionally a specific one). */
export function isUniqueViolation(err, constraintName) {
  const e = pgError(err);
  if (e?.code !== UNIQUE_VIOLATION) return false;
  return constraintName ? e.constraint === constraintName : true;
}

/** True when an INSERT/UPDATE broke an exclusion constraint (e.g. overlapping slots). */
export function isExclusionViolation(err, constraintName) {
  const e = pgError(err);
  if (e?.code !== EXCLUSION_VIOLATION) return false;
  return constraintName ? e.constraint === constraintName : true;
}
