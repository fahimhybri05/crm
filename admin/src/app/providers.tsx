'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { ApiProblem } from '@/lib/api';

const newClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        // An answer from the API is final; only a lost connection is worth repeating.
        retry: (count, error) => !(error instanceof ApiProblem) && count < 2,
      },
    },
  });

export function Providers({ nonce, children }: { nonce: string; children: ReactNode }) {
  const [client] = useState(newClient);
  return (
    <ThemeProvider attribute="class" nonce={nonce} disableTransitionOnChange>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
      <Toasts />
    </ThemeProvider>
  );
}

function Toasts() {
  const { resolvedTheme } = useTheme();
  return (
    <Toaster
      position="bottom-right"
      richColors
      theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      style={{ fontFamily: 'inherit' }}
      toastOptions={{ className: 'backdrop-blur-xl shadow-lg' }}
    />
  );
}
