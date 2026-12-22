import type { OrderScope, Permission } from '@crm/domain';
import { SYSTEM_USER_ID } from '@crm/db';

/** Who performs an action, and which orders they may see. */
export interface Actor {
  userId: string;
  permissions: ReadonlySet<string>;
  /** The agent this login belongs to. */
  agentId: string | null;
  scope: OrderScope;
  ip: string | null;
  /** Set when the request came with an API token rather than a session. */
  apiTokenId?: string;
}

export const SYSTEM_ACTOR: Actor = {
  userId: SYSTEM_USER_ID,
  permissions: new Set(),
  agentId: null,
  scope: { kind: 'all' },
  ip: null,
};

export const can = (actor: Actor, permission: Permission): boolean =>
  actor.permissions.has(permission);
