import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { IllustratedMessage } from '@/components/ui/illustrated-message';

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-content-center p-6">
      <IllustratedMessage
        size="large"
        illustration="not-found"
        titleAs="h1"
        title="There is no page here"
        description="The address may be wrong, or the record was removed."
        actions={
          <Button asChild variant="primary">
            <Link href="/">Go to the dashboard</Link>
          </Button>
        }
      />
    </main>
  );
}
