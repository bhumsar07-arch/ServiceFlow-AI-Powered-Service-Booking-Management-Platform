import SystemStatus from './components/SystemStatus.jsx';

/**
 * Milestone 0 shell. It proves the frontend builds, Tailwind works and the
 * browser can reach the backend. Real pages and routing arrive in Milestone 6.
 */
export default function App() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
            S
          </span>
          <span className="text-lg font-semibold text-slate-900">ServiceFlow</span>
          <span className="ml-auto rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
            Development build
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold text-slate-900">Project foundation is running</h1>
        <p className="mt-2 text-slate-600">
          The application pages are not built yet. This screen shows whether each backend dependency is reachable.
        </p>
        <div className="mt-8">
          <SystemStatus />
        </div>
      </main>
    </div>
  );
}
