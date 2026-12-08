import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { adminApi } from '../../services/endpoints.js';
import { timeAgo, titleCase } from '../../utils/format.js';
import { AiBadge, Alert, Button, Card, EmptyState, ErrorState, Loading, PageHeader, Pagination, Select, Stars, StatusBadge } from '../../components/ui.jsx';
import { ReviewInsights } from '../../components/ReviewInsights.jsx';

export default function AdminReviewsPage() {
  const [filters, setFilters] = useState({ sentiment: '', maxRating: '' });
  const [page, setPage] = useState(1);
  const insights = useAsync(() => adminApi.reviewInsights(), []);
  const list = useAsync(() => adminApi.reviews({ ...filters, page, limit: 15 }), [filters, page]);
  const action = useAction();
  const [notice, setNotice] = useState(null);

  return (
    <div className="space-y-6">
      <PageHeader title="Reviews" subtitle="AI classifies each written review in the background." />
      <Card>
        <h2 className="mb-3 flex items-center gap-2 font-semibold">
          Platform feedback themes <AiBadge />
        </h2>
        {insights.loading && <Loading />}
        {insights.error && <ErrorState message={insights.error} />}
        {insights.data && <ReviewInsights data={insights.data} />}
      </Card>

      <div className="flex flex-wrap gap-2">
        <Select className="w-48" value={filters.sentiment} onChange={(e) => (setFilters({ ...filters, sentiment: e.target.value }), setPage(1))} aria-label="Sentiment">
          <option value="">Any sentiment</option>
          <option value="NEGATIVE">Negative</option>
          <option value="NEUTRAL">Neutral</option>
          <option value="POSITIVE">Positive</option>
        </Select>
        <Select className="w-48" value={filters.maxRating} onChange={(e) => (setFilters({ ...filters, maxRating: e.target.value }), setPage(1))} aria-label="Rating">
          <option value="">Any rating</option>
          <option value="2">2★ or lower</option>
          <option value="3">3★ or lower</option>
        </Select>
      </div>
      <Alert>{action.error}</Alert>
      <Alert kind="info">{notice}</Alert>
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="No reviews match" />}
      <div className="space-y-3">
        {(list.data?.items ?? []).map((r) => (
          <Card key={r.id}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <Stars value={r.rating} /> <span className="ml-1 font-medium">{r.customer?.name}</span> →{' '}
                <Link to={`/providers/${r.provider.id}`} className="text-brand-700">
                  {r.provider.businessName}
                </Link>{' '}
                · {r.service.name}
              </span>
              <span className="text-xs text-slate-500">{timeAgo(r.createdAt)}</span>
            </div>
            {r.comment && <p className="mt-2 text-sm text-slate-700">{r.comment}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              {r.analysis ? (
                <>
                  <StatusBadge status={r.analysis.sentiment} />
                  {r.analysis.categories.map((c) => (
                    <span key={c} className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                      {titleCase(c)}
                    </span>
                  ))}
                  {r.analysis.summary && <span className="text-slate-500">· {r.analysis.summary}</span>}
                </>
              ) : (
                r.comment && <span className="text-slate-400">Not analysed yet</span>
              )}
              {r.comment && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={async () => {
                    const res = await action.run(() => adminApi.reanalyze(r.id));
                    if (res) setNotice(res.mode === 'inline' ? 'Re-analysis started. Refresh in a few seconds.' : 'Re-analysis queued.');
                  }}
                >
                  Re-analyse
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
