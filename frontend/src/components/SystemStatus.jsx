import { useCallback, useEffect, useState } from 'react';
import { getErrorMessage } from '../services/api.js';
import { fetchSystemStatus } from '../services/healthService.js';

const DEPENDENCIES = [
  { key: 'database', label: 'PostgreSQL', note: 'Required for everything' },
  { key: 'redis', label: 'Redis', note: 'Background jobs and notifications' },
  { key: 'aiService', label: 'AI service', note: 'Assistant and review analysis' },
];

const OVERALL = {
  ok: { text: 'All systems operational', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  degraded: { text: 'Running with reduced features', className: 'bg-amber-50 text-amber-800 ring-amber-200' },
  down: { text: 'Database unavailable', className: 'bg-rose-50 text-rose-700 ring-rose-200' },
};

function StatusDot({ up }) {
  return (
    <span
      className={`inline-block h-2.5 w-2.5 rounded-full ${up ? 'bg-emerald-500' : 'bg-rose-500'}`}
      aria-hidden="true"
    />
  );
}

/** Live view of GET /api/v1/health/ready. Useful during development to see what is running. */
export default function SystemStatus() {
  const [state, setState] = useState({ loading: true, data: null, error: null });

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await fetchSystemStatus();
      setState({ loading: false, data, error: null });
    } catch (error) {
      setState({ loading: false, data: null, error: getErrorMessage(error) });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { loading, data, error } = state;
  const overall = data ? OVERALL[data.status] : null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">System status</h2>
          <p className="text-sm text-slate-500">Live result from the backend readiness check</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? 'Checking…' : 'Refresh'}
        </button>
      </header>

      <div className="px-5 py-4">
        {error && (
          <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-200">
            {error}
          </p>
        )}

        {!error && !data && <p className="text-sm text-slate-500">Checking services…</p>}

        {data && (
          <>
            <p className={`mb-4 inline-flex rounded-full px-3 py-1 text-sm font-medium ring-1 ${overall.className}`}>
              {overall.text}
            </p>
            <ul className="divide-y divide-slate-100">
              {DEPENDENCIES.map(({ key, label, note }) => {
                const check = data.checks[key];
                const up = check.status === 'up';
                return (
                  <li key={key} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{label}</p>
                      <p className="text-sm text-slate-500">{note}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-sm text-slate-700">
                      <StatusDot up={up} />
                      <span>{up ? `Up · ${check.latencyMs} ms` : 'Down'}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
