import { Link, useSearchParams } from 'react-router-dom';
import { useAsync } from '../hooks/useAsync.js';
import { catalogApi, providerApi } from '../services/endpoints.js';
import { formatMoney, localDayRange } from '../utils/format.js';
import { Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Pagination, Select, Stars } from '../components/ui.jsx';

/** Provider search. Filters live in the URL, so a search can be bookmarked or shared. */
export default function ProvidersPage() {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(params.entries());
  const page = Number(filters.page ?? 1);

  const categories = useAsync(() => catalogApi.categories(), []);
  const services = useAsync(() => catalogApi.services({ categoryId: filters.categoryId }).then((r) => r.items), [filters.categoryId]);

  const results = useAsync(() => {
    const { date, ...rest } = filters;
    const range = date ? localDayRange(date) : {};
    return providerApi.search({ ...rest, availableFrom: range.from, availableTo: range.to, page, limit: 12 });
  }, [params.toString()]);

  const update = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'categoryId') next.delete('serviceId');
    if (key !== 'page') next.delete('page');
    setParams(next);
  };

  return (
    <div>
      <PageHeader title="Find a professional" subtitle="Only verified, approved providers are listed." />
      <Card className="mb-6 grid gap-3 md:grid-cols-6">
        <Field label="Category">
          <Select value={filters.categoryId ?? ''} onChange={(e) => update('categoryId', e.target.value)}>
            <option value="">All</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Service">
          <Select value={filters.serviceId ?? ''} onChange={(e) => update('serviceId', e.target.value)}>
            <option value="">Any</option>
            {(services.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="City">
          <Input defaultValue={filters.city ?? ''} placeholder="e.g. Pune" onBlur={(e) => update('city', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && update('city', e.target.value.trim())} />
        </Field>
        <Field label="Available on">
          <Input type="date" value={filters.date ?? ''} onChange={(e) => update('date', e.target.value)} />
        </Field>
        <Field label="Min rating">
          <Select value={filters.minRating ?? ''} onChange={(e) => update('minRating', e.target.value)}>
            <option value="">Any</option>
            {[4.5, 4, 3].map((r) => (
              <option key={r} value={r}>
                {r}+
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Sort by">
          <Select value={filters.sort ?? 'rating'} onChange={(e) => update('sort', e.target.value)}>
            <option value="rating">Rating</option>
            <option value="experience">Experience</option>
            <option value="price" disabled={!filters.serviceId}>
              Price (pick a service)
            </option>
          </Select>
        </Field>
      </Card>

      {results.loading && <Loading />}
      {results.error && <ErrorState message={results.error} onRetry={results.reload} />}
      {results.data && results.data.items.length === 0 && <EmptyState title="No providers match" message="Try another date, city or category." />}
      {results.data && results.data.items.length > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {results.data.items.map((p) => (
              <Link key={p.id} to={`/providers/${p.id}${filters.serviceId ? `?serviceId=${filters.serviceId}` : ''}`} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 hover:shadow">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-slate-900">{p.businessName}</p>
                  {p.price != null && <span className="text-sm font-semibold text-brand-700">{formatMoney(p.price)}</span>}
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  {p.city} · {p.experienceYears} yrs experience
                </p>
                <p className="mt-2 flex items-center gap-2 text-sm">
                  <Stars value={p.averageRating} /> <span className="text-slate-600">{p.averageRating.toFixed(1)} ({p.reviewCount})</span>
                </p>
                {p.description && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{p.description}</p>}
              </Link>
            ))}
          </div>
          <Pagination meta={results.data.meta} onPage={(n) => update('page', String(n))} />
        </>
      )}
    </div>
  );
}
