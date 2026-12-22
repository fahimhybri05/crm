import { err, ok, type Result } from './result.js';

export const SERVICE_STATUSES = [
  'draft',
  'booked',
  'scheduled',
  'installed',
  'cancelled',
  'disconnected',
] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const COMMISSION_STATUSES = [
  'not_due',
  'expected',
  'paid',
  'missing',
  'disputed',
  'clawed_back',
  'void',
] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

type TransitionMap<S extends string> = Readonly<Record<S, readonly S[]>>;

export const SERVICE_TRANSITIONS: TransitionMap<ServiceStatus> = {
  draft: ['booked'],
  booked: ['scheduled', 'cancelled'],
  scheduled: ['installed', 'cancelled'],
  installed: ['disconnected'],
  cancelled: [],
  disconnected: [],
};

export const COMMISSION_TRANSITIONS: TransitionMap<CommissionStatus> = {
  not_due: ['expected', 'void'],
  expected: ['paid', 'missing'],
  paid: ['clawed_back'],
  missing: ['disputed'],
  disputed: ['paid'],
  clawed_back: [],
  void: [],
};

export interface Override {
  permitted: boolean;
  reason: string;
}

export interface Transition<S> {
  from: S;
  to: S;
  forced: boolean;
}

export type TransitionError =
  'same_status' | 'not_allowed' | 'override_not_permitted' | 'override_reason_required';

function transition<S extends string>(
  map: TransitionMap<S>,
  from: S,
  to: S,
  override?: Override,
): Result<Transition<S>, TransitionError> {
  if (from === to) return err('same_status');
  if (map[from].includes(to)) return ok({ from, to, forced: false });
  if (!override) return err('not_allowed');
  if (!override.permitted) return err('override_not_permitted');
  if (override.reason.trim() === '') return err('override_reason_required');
  return ok({ from, to, forced: true });
}

export const transitionService = (from: ServiceStatus, to: ServiceStatus, override?: Override) =>
  transition(SERVICE_TRANSITIONS, from, to, override);

export const transitionCommission = (
  from: CommissionStatus,
  to: CommissionStatus,
  override?: Override,
) => transition(COMMISSION_TRANSITIONS, from, to, override);

/**
 * The only automatic coupling between the machines: install makes commission due, cancel voids
 * it. Cancelling an installed order whose commission is still expected (a forced correction) voids
 * it too; once the provider paid, it stays paid and reconciliation rule R2 flags it. These are
 * system steps: people still cannot move an expected commission to void by hand.
 */
export function commissionAfterService(
  service: ServiceStatus,
  commission: CommissionStatus,
): CommissionStatus {
  if (service === 'installed' && commission === 'not_due') return 'expected';
  if (service === 'cancelled' && (commission === 'not_due' || commission === 'expected')) {
    return 'void';
  }
  return commission;
}

/** Shortest chain of allowed steps from one status to another, or null when there is none. */
export function transitionPath<S extends string>(
  map: Readonly<Record<S, readonly S[]>>,
  from: S,
  to: S,
): S[] | null {
  const queue: S[][] = [[from]];
  const seen = new Set<S>([from]);
  for (let path = queue.shift(); path; path = queue.shift()) {
    const last = path.at(-1) ?? from;
    if (last === to) return path.slice(1);
    for (const next of map[last]) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }
  return null;
}

/**
 * Steps that bring an order to the status in a file. Empty when the order is already at or past it,
 * because an older file must never move an order backwards. Null when the two cannot be joined.
 */
export const catchUpPath = <S extends string>(
  map: Readonly<Record<S, readonly S[]>>,
  current: S,
  inFile: S,
): S[] | null => (transitionPath(map, inFile, current) ? [] : transitionPath(map, current, inFile));
