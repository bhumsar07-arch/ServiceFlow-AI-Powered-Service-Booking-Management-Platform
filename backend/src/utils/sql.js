/**
 * Builds a "contains" pattern for ILIKE from user input.
 *
 * The value is still sent to PostgreSQL as a query parameter, so there is no
 * SQL injection risk. This escaping handles a different problem: % and _ are
 * wildcards inside a LIKE pattern, so a user typing "%" would otherwise match
 * every row.
 */
export function containsPattern(text) {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

/** Matches the whole value, ignoring case, with wildcards disabled. */
export function exactPattern(text) {
  return text.replace(/[\\%_]/g, '\\$&');
}

/** numeric columns arrive from the driver as strings ("499.00"); the API returns numbers. */
export function toNumber(value) {
  return value === null || value === undefined ? value : Number(value);
}
