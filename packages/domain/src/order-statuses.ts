import {
  SERVICE_STATUSES,
  SERVICE_TRANSITIONS,
  type Override,
  type ServiceStatus,
} from './lifecycle.js';
import { err, ok, type Result } from './result.js';

/**
 * Order statuses are configurable (spec §5.3). Each one sits on a fixed stage of the service line,
 * and the stage alone carries the meaning: commission, reconciliation and agent pay read the stage,
 * never a status name. A stage can hold several statuses, for example "Tech booked" and "Tech
 * rescheduled" both on `scheduled`. Exactly one status per stage is its default, used when the
 * system moves an order by stage (imports, rollbacks).
 */
export const STATUS_TONES = ['neutral', 'good', 'warning', 'critical'] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

export interface StatusFlags {
  /** Earns commission. */
  isInstalled: boolean;
  /** Ended without service, or ended after install (a disconnect). */
  isCancelled: boolean;
  /** Still waiting for an install: shows in follow-up lists and the install board. */
  isOpen: boolean;
}

export const statusFlags = (stage: ServiceStatus): StatusFlags => ({
  isInstalled: stage === 'installed',
  isCancelled: stage === 'cancelled' || stage === 'disconnected',
  isOpen: stage === 'booked' || stage === 'scheduled',
});

export interface StatusDefinition {
  id: string;
  stage: ServiceStatus;
  active: boolean;
}

export interface StatusEdge {
  fromId: string;
  toId: string;
  /** The step is outside the fixed stage line, so it needs `orders.override` and a reason. */
  needsOverride: boolean;
}

/** Whether a step between two stages is a normal one: the same stage, or a step of the line. */
export const stagesAllow = (from: ServiceStatus, to: ServiceStatus): boolean =>
  from === to || SERVICE_TRANSITIONS[from].includes(to);

export type EdgeError = 'same_status' | 'override_required';

/** Checks a configured step. A step that leaves the stage line must be marked as needing override. */
export function checkEdge(
  from: StatusDefinition,
  to: StatusDefinition,
  needsOverride: boolean,
): Result<StatusEdge, EdgeError> {
  if (from.id === to.id) return err('same_status');
  if (!needsOverride && !stagesAllow(from.stage, to.stage)) return err('override_required');
  return ok({ fromId: from.id, toId: to.id, needsOverride });
}

export interface StatusTransition {
  from: StatusDefinition;
  to: StatusDefinition;
  forced: boolean;
  /** False when both statuses share a stage: the order's service status and commission stay. */
  changesStage: boolean;
}

export type StatusTransitionError =
  'same_status' | 'not_allowed' | 'override_not_permitted' | 'override_reason_required';

/**
 * Moves an order from one status to another. A configured step along the stage line is taken as
 * is; a step marked as needing override, a step to an inactive status, a step against the stage
 * line, or a step that is not configured needs an override with a reason.
 */
export function transitionStatus(
  from: StatusDefinition,
  to: StatusDefinition,
  edges: readonly StatusEdge[],
  override?: Override,
): Result<StatusTransition, StatusTransitionError> {
  if (from.id === to.id) return err('same_status');
  const changesStage = from.stage !== to.stage;
  const edge = edges.find((e) => e.fromId === from.id && e.toId === to.id);
  // The stage line is checked here too, so a step stored by other means cannot skip a stage.
  if (edge && !edge.needsOverride && to.active && stagesAllow(from.stage, to.stage)) {
    return ok({ from, to, forced: false, changesStage });
  }
  if (!override) return err('not_allowed');
  if (!override.permitted) return err('override_not_permitted');
  if (override.reason.trim() === '') return err('override_reason_required');
  return ok({ from, to, forced: true, changesStage });
}

/** The statuses an order can move to from its current one, in the order the edges list them. */
export const nextStatuses = <S extends StatusDefinition>(
  from: StatusDefinition,
  edges: readonly StatusEdge[],
  statuses: readonly S[],
): { status: S; needsOverride: boolean }[] =>
  edges.flatMap((edge) => {
    if (edge.fromId !== from.id) return [];
    const status = statuses.find((s) => s.id === edge.toId && s.active);
    return status ? [{ status, needsOverride: edge.needsOverride }] : [];
  });

export interface DefaultStatus {
  code: string;
  name: string;
  stage: ServiceStatus;
  tone: StatusTone;
}

/** One status per stage, as the CRM shipped before statuses became configurable. */
export const DEFAULT_ORDER_STATUSES: readonly DefaultStatus[] = [
  { code: 'draft', name: 'Draft', stage: 'draft', tone: 'neutral' },
  { code: 'booked', name: 'Booked', stage: 'booked', tone: 'neutral' },
  { code: 'scheduled', name: 'Scheduled', stage: 'scheduled', tone: 'warning' },
  { code: 'installed', name: 'Installed', stage: 'installed', tone: 'good' },
  { code: 'cancelled', name: 'Cancelled', stage: 'cancelled', tone: 'critical' },
  { code: 'disconnected', name: 'Disconnected', stage: 'disconnected', tone: 'critical' },
];

/** The default steps, by status code: the stage line, plus re-opening an install with override. */
export const DEFAULT_STATUS_STEPS: readonly { from: string; to: string; needsOverride: boolean }[] =
  [
    ...SERVICE_STATUSES.flatMap((from) =>
      SERVICE_TRANSITIONS[from].map((to) => ({ from, to, needsOverride: false })),
    ),
    { from: 'installed', to: 'scheduled', needsOverride: true },
  ];
