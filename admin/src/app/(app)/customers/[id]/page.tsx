import type { Metadata } from 'next';
import { CustomerPage } from '@/features/customer';

export const metadata: Metadata = { title: 'Customer' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CustomerPage id={(await params).id} />;
}
