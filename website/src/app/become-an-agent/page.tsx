import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ApplicationForm } from '@/components/application-form';
import { ServicePage } from '@/components/service-page';
import { getSite, siteName } from '@/lib/api';
import { browserApiUrl } from '@/lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSite();
  return {
    title: 'Become an agent',
    description: `Apply to sell with ${siteName(site)}.`,
  };
}

export default async function BecomeAnAgentPage() {
  const site = await getSite();
  const { recruitment, turnstileSiteKey } = site.settings;
  if (!recruitment.enabled) notFound();
  return (
    <ServicePage title="Become an agent" intro={recruitment.intro}>
      <ApplicationForm
        settings={{
          apiUrl: browserApiUrl(),
          consentText: recruitment.consentText,
          successMessage: recruitment.successMessage,
          turnstileSiteKey,
        }}
      />
    </ServicePage>
  );
}
