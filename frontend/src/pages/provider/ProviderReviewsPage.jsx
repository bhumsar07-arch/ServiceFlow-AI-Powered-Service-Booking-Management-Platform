import { useState } from 'react';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { providerApi } from '../../services/endpoints.js';
import { timeAgo, titleCase } from '../../utils/format.js';
import { AiBadge, Alert, Button, Card, EmptyState, ErrorState, Loading, PageHeader, Pagination, Stars, StatusBadge } from '../../components/ui.jsx';
import { ReviewInsights } from '../../components/ReviewInsights.jsx';

export default function ProviderReviewsPage() {
  const [page, setPage] = useState(1);
  const reviews = useAsync(() => providerApi.myReviews({ page, limit: 10 }), [page]);
  const insights = useAsync(() => providerApi.myReviewInsights(), []);
  const [summary, setSummary] = useState(null);
  const summarize = useAction();

  return (
    <div className="space-y-6">
      <PageHeader title="Reviews and feedback" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 flex items-center gap-2 font-semibold">
            Feedback themes <AiBadge />
          </h2>
          {insights.loading && <Loading />}
          {insights.data && <ReviewInsights data={insights.data} />}
        </Card>
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold">
              Summary of recent reviews <AiBadge />
            </h2>
            <Button size="sm" variant="secondary" busy={summarize.busy} onClick={async () => setSummary((await summarize.run(() => providerApi.myReviewSummary())) ?? summary)}>
              {summary ? 'Refresh' : 'Summarise'}
            </Button>
          </div>
          <div className="mt-3 space-y-3 text-sm">
            <Alert>{summarize.error}</Alert>
            {!summary && !summarize.error && <p className="text-slate-500">Generates a short summary of what customers praise and what they would like improved.</p>}
            {summary && (
              <>
                <p className="text-slate-700">{summary.summary ?? summary.note}</p>
                {summary.strengths?.length > 0 && <p><span className="font-medium text-emerald-700">Strengths:</span> {summary.strengths.join(', ')}</p>}
                {summary.improvements?.length > 0 && <p><span className="font-medium text-amber-700">To improve:</span> {summary.improvements.join(', ')}</p>}
                <p className="text-xs text-slate-500">Based on {summary.reviewCount} recent written review(s). AI-generated.</p>
              </>
            )}
          </div>
        </Card>
      </div>

      {reviews.loading && !reviews.data && <Loading />}
      {reviews.error && <ErrorState message={reviews.error} onRetry={reviews.reload} />}
      {reviews.data?.items.length === 0 && <EmptyState title="No reviews yet" message="Reviews appear after customers rate completed jobs." />}
      <div className="space-y-3">
        {(reviews.data?.items ?? []).map((r) => (
          <Card key={r.id}>
            <div className="flex items-center justify-between text-sm">
              <span>
                <Stars value={r.rating} /> <span className="ml-1 font-medium">{r.customer?.name}</span> · {r.service.name}
              </span>
              <span className="text-xs text-slate-500">{timeAgo(r.createdAt)}</span>
            </div>
            {r.comment && <p className="mt-2 text-sm text-slate-700">{r.comment}</p>}
            {r.analysis ? (
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                <StatusBadge status={r.analysis.sentiment} />
                {r.analysis.categories.map((c) => (
                  <span key={c} className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                    {titleCase(c)}
                  </span>
                ))}
              </div>
            ) : (
              r.comment && <p className="mt-2 text-xs text-slate-400">AI analysis pending</p>
            )}
          </Card>
        ))}
      </div>
      <Pagination meta={reviews.data?.meta} onPage={setPage} />
    </div>
  );
}
