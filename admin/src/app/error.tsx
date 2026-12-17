'use client';

import { Button } from '@/components/ui/button';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-dvh place-content-center gap-3 p-6">
      <h1>This page could not load</h1>
      <p className="max-w-prose text-muted">
        The server did not answer as expected. Try again. If it keeps happening, check that the API
        is running{error.digest ? ` and look for ${error.digest} in the log` : ''}.
      </p>
      <Button variant="primary" onClick={reset} className="justify-self-start">
        Try again
      </Button>
    </main>
  );
}
