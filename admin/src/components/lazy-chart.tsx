'use client';

import dynamic from 'next/dynamic';
import { Loading } from './ui/feedback';

export const LazyChart = dynamic(() => import('./chart'), {
  ssr: false,
  loading: () => <Loading />,
});
