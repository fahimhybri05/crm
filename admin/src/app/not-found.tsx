import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-content-center gap-3 p-6">
      <h1>There is no page here</h1>
      <p className="text-muted">The address may be wrong, or the record was removed.</p>
      <Button asChild variant="primary" className="justify-self-start">
        <Link href="/">Go to the dashboard</Link>
      </Button>
    </main>
  );
}
