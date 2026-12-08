import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { titleCase } from '../utils/format.js';

const SENTIMENT_COLORS = { POSITIVE: '#059669', NEUTRAL: '#94a3b8', NEGATIVE: '#dc2626' };

/** Sentiment split and most frequent feedback categories, from AI review analysis. */
export function ReviewInsights({ data }) {
  const { totals, sentiment, categories } = data;
  if (!totals?.reviews) return <p className="text-sm text-slate-500">No reviews yet.</p>;
  if (!totals.analyzed) {
    return <p className="text-sm text-slate-500">{totals.reviews} review(s), none analysed yet. Analysis runs in the background when an AI key is configured.</p>;
  }

  const pie = Object.entries(sentiment)
    .filter(([, v]) => v > 0)
    .map(([name, value]) => ({ name, value }));
  const bars = categories.slice(0, 8).map((c) => ({ name: titleCase(c.category), total: c.total }));

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <p className="text-xs uppercase text-slate-500">Sentiment ({totals.analyzed} of {totals.reviews} analysed)</p>
        <ResponsiveContainer width="100%" height={180}>
          <PieChart>
            <Pie data={pie} dataKey="value" nameKey="name" innerRadius={40} outerRadius={70} paddingAngle={2}>
              {pie.map((entry) => (
                <Cell key={entry.name} fill={SENTIMENT_COLORS[entry.name]} />
              ))}
            </Pie>
            <Tooltip formatter={(v, n) => [v, titleCase(n)]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="flex justify-center gap-3 text-xs">
          {Object.entries(sentiment).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: SENTIMENT_COLORS[k] }} /> {titleCase(k)} {v}
            </span>
          ))}
        </div>
      </div>
      <div>
        <p className="text-xs uppercase text-slate-500">Most mentioned</p>
        {bars.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No themes detected.</p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={bars} layout="vertical" margin={{ left: 20 }}>
              <XAxis type="number" allowDecimals={false} fontSize={11} />
              <YAxis type="category" dataKey="name" width={110} fontSize={11} />
              <Tooltip />
              <Bar dataKey="total" fill="#4f46e5" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
