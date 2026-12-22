import type { Metadata } from 'next';
import { ApplicantsPage } from '@/features/applicants';

export const metadata: Metadata = { title: 'Applicants' };

export default function Page() {
  return <ApplicantsPage />;
}
