/** Display helpers. Dates are shown in the VIEWER's own timezone (the browser's). */

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export const formatMoney = (value) => (value == null ? '—' : money.format(Number(value)));
export const formatDateTime = (value) => (value ? dateTime.format(new Date(value)) : '—');
export const formatDay = (value) => dateOnly.format(new Date(value));
export const formatTime = (value) => timeOnly.format(new Date(value));

export function timeAgo(value) {
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDateTime(value);
}

/** Start and end of a local calendar day, as UTC ISO strings for the API. */
export function localDayRange(yyyyMmDd) {
  const start = new Date(`${yyyyMmDd}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

/** Today's date as YYYY-MM-DD in the viewer's timezone (for <input type="date">). */
export function todayInput(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Groups slots by local day for display. */
export function groupByDay(slots) {
  const groups = new Map();
  for (const slot of slots) {
    const key = new Date(slot.startTime).toDateString();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(slot);
  }
  return [...groups.entries()].map(([day, items]) => ({ day, items }));
}

export const titleCase = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** A random key for Idempotency-Key headers. */
export const newIdempotencyKey = () => crypto.randomUUID();
