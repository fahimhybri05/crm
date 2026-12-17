'use client';

import { Button } from '@/components/ui/button';
import { IllustratedMessage } from '@/components/ui/illustrated-message';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-dvh place-content-center p-6">
      <IllustratedMessage
        size="large"
        illustration="error"
        titleAs="h1"
        title="This page could not load"
        description={`The server did not answer as expected. Try again. If it keeps happening, check that the API is running${error.digest ? ` and look for ${error.digest} in the log` : ''}.`}
        actions={
          <Button variant="primary" onClick={reset}>
            Try again
          </Button>
        }
      />
    </main>
  );
}
