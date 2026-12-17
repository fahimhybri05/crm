import { CircleAlert, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button';
import {
  IllustratedMessage,
  type IllustratedMessageSize,
  type IllustrationName,
} from './illustrated-message';

export { IllustratedMessage, type IllustratedMessageSize, type IllustrationName };

const TONES = {
  neutral: 'bg-ground text-muted',
  good: 'bg-good-wash text-good',
  warning: 'bg-warning-wash text-warning',
  critical: 'bg-critical-wash text-critical',
};
export type Tone = keyof typeof TONES;

export function Tag({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border border-current/15 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap',
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Notice({
  tone = 'warning',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex gap-2.5 rounded-xl border border-current/15 px-3.5 py-2.5 backdrop-blur-md',
        TONES[tone],
        className,
      )}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: Error | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <Notice tone="critical">
      <p role="alert">{error.message}</p>
      {onRetry && (
        <Button className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Notice>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2.5 py-10 text-sm text-muted"
    >
      <LoaderCircle className="size-4.5 animate-spin text-primary" aria-hidden />
      <span>{label}…</span>
    </div>
  );
}

export function Empty({
  title,
  description,
  actions,
  illustration = 'no-data',
  size = 'default',
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  illustration?: IllustrationName;
  size?: IllustratedMessageSize;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <IllustratedMessage
      illustration={illustration}
      title={title}
      description={description}
      actions={actions}
      size={size}
      className={className}
    >
      {children}
    </IllustratedMessage>
  );
}
