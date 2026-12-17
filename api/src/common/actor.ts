import type { Permission } from '@crm/domain';
import { SYSTEM_USER_ID } from '@crm/db';

/** Who performs an action. */
export interface Actor {
  userId: string;
  permissions: ReadonlySet<string>;
  ip: string | null;
}

export const SYSTEM_ACTOR: Actor = { userId: SYSTEM_USER_ID, permissions: new Set(), ip: null };

export const can = (actor: Actor, permission: Permission): boolean =>
  actor.permissions.has(permission);
