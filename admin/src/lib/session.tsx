'use client';

import type { api, ResponseOf } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import { createContext, use, type ReactNode } from 'react';

export type Session = ResponseOf<typeof api.auth.me>;
interface SessionContext {
  session: Session;
  timeZone: string;
}

const Context = createContext<SessionContext | null>(null);

export function SessionProvider({ children, ...value }: SessionContext & { children: ReactNode }) {
  return <Context value={value}>{children}</Context>;
}

export function useSession(): Session & {
  can: (permission: Permission) => boolean;
  /** Today's date where the business works, which can differ from the user's own date. */
  today: string;
} {
  const context = use(Context);
  if (!context) throw new Error('useSession needs a SessionProvider');
  const { session, timeZone } = context;
  return {
    ...session,
    can: (permission) => session.permissions.includes(permission),
    today: new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(new Date()),
  };
}
