import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useAsync } from '../hooks/useAsync.js';
import { aiApi, catalogApi } from '../services/endpoints.js';
import { AiBadge, Alert, Button, Card, Textarea } from '../components/ui.jsx';
import { titleCase as titleCaseSafe } from '../utils/format.js';

/**
 * Landing page. Customers can describe their problem in their own words and
 * the AI turns it into a structured search (service, date, city). The result
 * only pre-fills the search page; nothing is booked.
 */
export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const categories = useAsync(() => catalogApi.categories(), []);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState(null);
  const parse = useAction();

  const searchFromParsed = () => {
    const params = new URLSearchParams();
    if (parsed.serviceId) params.set('serviceId', parsed.serviceId);
    if (parsed.city) params.set('city', parsed.city);
    if (parsed.preferredDate) params.set('date', parsed.preferredDate);
    navigate(`/providers?${params}`);
  };

  return (
    <div className="space-y-12">
      <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-900 px-6 py-12 text-white md:px-12">
        <h1 className="max-w-2xl text-3xl font-bold md:text-4xl">Trusted home services, booked in minutes.</h1>
        <p className="mt-3 max-w-xl text-brand-100">Plumbers, electricians, cleaners and more. Compare verified professionals, pick a time, and track the job.</p>

        <Card className="mt-8 max-w-2xl text-slate-900">
          <div className="flex items-center gap-2">
            <p className="font-medium">Describe what you need</p>
            <AiBadge />
          </div>
          {user?.role === 'CUSTOMER' ? (
            <form
              className="mt-3 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const result = await parse.run(() => aiApi.parseRequest(text));
                if (result) setParsed(result);
              }}
            >
              <Textarea rows={3} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="e.g. My kitchen tap has been leaking since yesterday, need someone tomorrow morning in Pune" />
              <Alert>{parse.error}</Alert>
              <Button type="submit" busy={parse.busy} disabled={text.trim().length < 5}>
                Understand my request
              </Button>
            </form>
          ) : (
            <p className="mt-2 text-sm text-slate-600">
              <Link to="/login" className="font-medium text-brand-700">
                Log in as a customer
              </Link>{' '}
              to describe your problem in plain words, or{' '}
              <Link to="/providers" className="font-medium text-brand-700">
                browse professionals
              </Link>
              .
            </p>
          )}

          {parsed && (
            <div className="mt-4 space-y-3 rounded-lg bg-slate-50 p-4 text-sm">
              {parsed.safetyNotice && <Alert kind="warning">⚠ {parsed.safetyNotice}</Alert>}
              <p className="text-slate-700">{parsed.problemSummary}</p>
              <dl className="grid grid-cols-2 gap-2">
                <Info label="Service" value={parsed.serviceName ?? 'Not sure yet'} />
                <Info label="Urgency" value={titleCaseSafe(parsed.urgency)} />
                <Info label="Date" value={parsed.preferredDate ?? 'Any'} />
                <Info label="City" value={parsed.city ?? 'Not given'} />
              </dl>
              {parsed.followUpQuestions?.length > 0 && (
                <ul className="list-disc pl-5 text-slate-600">
                  {parsed.followUpQuestions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2">
                <Button onClick={searchFromParsed}>Find matching pros</Button>
                <Button variant="secondary" onClick={() => navigate('/assistant')}>
                  Chat with the assistant
                </Button>
              </div>
              <p className="text-xs text-slate-500">AI suggestions can be wrong. Check the details before booking.</p>
            </div>
          )}
        </Card>
      </section>

      <section>
        <h2 className="text-xl font-semibold">Browse by category</h2>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          {(categories.data ?? []).map((c) => (
            <Link key={c.id} to={`/providers?categoryId=${c.id}`} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 hover:shadow">
              <p className="font-medium">{c.name}</p>
              {c.description && <p className="mt-1 line-clamp-2 text-sm text-slate-500">{c.description}</p>}
            </Link>
          ))}
        </div>
        {categories.error && <Alert>{categories.error}</Alert>}
      </section>
    </div>
  );
}

function Info({ label, value }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-800">{value}</dd>
    </div>
  );
}
