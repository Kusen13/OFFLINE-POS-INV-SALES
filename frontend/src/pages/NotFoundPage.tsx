import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="min-h-dvh bg-surface-950 flex flex-col items-center justify-center p-8 text-center">
      <div className="w-20 h-20 rounded-3xl bg-surface-850 border border-surface-750 flex items-center justify-center text-primary-400 mb-6 shadow-xl">
        <svg className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      </div>
      <h1 className="text-3xl font-bold text-surface-100 mb-2">Page Not Found</h1>
      <p className="text-surface-400 mb-8 max-w-md">
        The page you're looking for doesn't exist or has been moved.
      </p>
      <div className="flex gap-3">
        <Link
          to="/pos"
          className="px-6 py-3 rounded-xl bg-primary-600 text-white font-medium hover:bg-primary-500 transition-colors"
        >
          Go to POS
        </Link>
        <Link
          to="/dashboard"
          className="px-6 py-3 rounded-xl bg-surface-700 text-surface-200 font-medium hover:bg-surface-600 transition-colors"
        >
          Go to Dashboard
        </Link>
      </div>
    </div>
  );
}
