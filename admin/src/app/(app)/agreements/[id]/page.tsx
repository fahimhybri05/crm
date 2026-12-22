import type { Metadata } from 'next';
import { AgreementReviewPage } from '@/features/agreement-review';

export const metadata: Metadata = { title: 'Review agreement' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AgreementReviewPage id={(await params).id} />;
}
