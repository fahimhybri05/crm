'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-6xl px-5 py-24">
      <h1 className="font-display text-4xl font-extrabold tracking-tight">
        The page could not load
      </h1>
      <p className="mt-3 text-lg text-muted">Try again in a moment.</p>
      <button type="button" className="btn mt-8" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
