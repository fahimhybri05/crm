import type { Metadata } from 'next';
import { ApplicantPage } from '@/features/applicants';

export const metadata: Metadata = { title: 'Applicant' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ApplicantPage id={(await params).id} />;
}
