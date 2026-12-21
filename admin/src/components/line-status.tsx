import type { CommissionStatus, ServiceStatus } from '@crm/domain';
import { cn } from '@/lib/cn';
import { humanize } from '@/lib/format';

type Segment = 'on' | 'off' | 'broken';
type Line = readonly Segment[];

const SERVICE: Readonly<Record<ServiceStatus, Line>> = {
  draft: ['off', 'off', 'off'],
  booked: ['on', 'off', 'off'],
  scheduled: ['on', 'on', 'off'],
  installed: ['on', 'on', 'on'],
  cancelled: ['on', 'broken', 'off'],
  disconnected: ['on', 'on', 'broken'],
};
const COMMISSION: Readonly<Record<CommissionStatus, Line>> = {
  not_due: ['off', 'off', 'off'],
  expected: ['on', 'off', 'off'],
  missing: ['on', 'broken', 'off'],
  disputed: ['on', 'broken', 'off'],
  paid: ['on', 'on', 'on'],
  clawed_back: ['on', 'on', 'broken'],
  void: ['off', 'off', 'off'],
};

export const COMMISSION_LABELS: Readonly<Record<CommissionStatus, string>> = {
  not_due: 'Not due',
  expected: 'Expected',
  paid: 'Paid',
  missing: 'Missing',
  disputed: 'Disputed',
  clawed_back: 'Clawed back',
  void: 'Not owed',
};
export const serviceLabel = (status: ServiceStatus): string => humanize(status);

function Track({ line, color }: { line: Line; color: string }) {
  return (
    <span className="flex w-12 shrink-0 gap-0.5" aria-hidden>
      {line.map((segment, index) => (
        <span
          key={index}
          className={cn(
            'h-1.5 flex-1 first:rounded-l-full last:rounded-r-full',
            segment === 'on' && color,
            segment === 'off' && 'bg-line',
            segment === 'broken' &&
              'bg-[repeating-linear-gradient(115deg,var(--critical)_0_2px,transparent_2px_4px)]',
          )}
        />
      ))}
    </span>
  );
}

/**
 * An order's two separate lines: the service above, its commission below. A broken segment shows
 * where a line stopped. The words carry the same meaning, so nothing depends on color.
 */
export function LineStatus({
  service,
  commission,
  label,
}: {
  service: ServiceStatus;
  commission: CommissionStatus;
  /** The configured status name; the track still shows the stage. */
  label?: string;
}) {
  const isBroken = COMMISSION[commission].includes('broken');
  return (
    <span className="grid gap-0.5 leading-tight whitespace-nowrap">
      <span className="flex items-center gap-2">
        <Track line={SERVICE[service]} color="bg-service" />
        <span>
          <span className="sr-only">Status: </span>
          {label ?? serviceLabel(service)}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <Track line={COMMISSION[commission]} color="bg-commission" />
        <span className={cn('text-muted', isBroken && 'font-semibold text-critical')}>
          <span className="sr-only">Commission: </span>
          {COMMISSION_LABELS[commission]}
        </span>
      </span>
    </span>
  );
}

type HistoryEntry = {
  kind: 'service' | 'payout' | 'note';
  from: string | null;
  to: string | null;
  fromName: string | null;
  toName: string | null;
};

/** One line for an entry of an order's history. Service steps use the status names of the time. */
export function describeHistoryEntry(entry: HistoryEntry): string {
  if (entry.kind === 'note') return 'Note';
  if (entry.kind === 'service') {
    const name = (stage: string | null, recorded: string | null) =>
      recorded ?? (stage ? serviceLabel(stage as ServiceStatus) : '');
    const to = name(entry.to, entry.toName);
    return entry.from ? `Status: ${name(entry.from, entry.fromName)} to ${to}` : `Status: ${to}`;
  }
  const name = (status: string | null) => COMMISSION_LABELS[status as CommissionStatus] ?? '';
  return entry.from
    ? `Commission: ${name(entry.from)} to ${name(entry.to)}`
    : `Commission: ${name(entry.to)}`;
}
