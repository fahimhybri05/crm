import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ServicePage } from '@/components/service-page';
import { StatusLookupForm } from '@/components/status-lookup-form';
import { getSite } from '@/lib/api';
import { browserApiUrl } from '@/lib/config';

export function generateMetadata(): Metadata {
  return {
    title: 'Check your order',
    description: 'See where your order is and when it will be installed.',
    // A form for one customer's details: nothing here for a search engine to index.
    robots: { index: false },
  };
}

export default async function OrderStatusPage() {
  const site = await getSite();
  const { statusLookup, turnstileSiteKey } = site.settings;
  if (!statusLookup.enabled) notFound();
  return (
    <ServicePage
      title="Check your order"
      intro={
        statusLookup.intro ??
        'Enter the account number from your bill and the postal code where the service is installed.'
      }
    >
      <StatusLookupForm settings={{ apiUrl: browserApiUrl(), turnstileSiteKey }} />
    </ServicePage>
  );
}
