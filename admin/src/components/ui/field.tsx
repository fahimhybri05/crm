'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

const CONTROL =
  'h-9 w-full rounded-xl border bg-surface/75 px-3 text-sm shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] backdrop-blur-sm transition-all placeholder:text-muted hover:border-primary/40 focus:border-primary focus:bg-surface/95 focus:ring-4 focus:ring-primary/20 aria-invalid:border-critical disabled:opacity-60';

interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  /** Hides the label visually, for filters whose meaning is clear from their options. */
  compact?: boolean;
}

function Wrapper({
  id,
  label,
  error,
  hint,
  compact,
  className,
  children,
}: FieldProps & { id: string; className?: string | undefined; children: ReactNode }) {
  return (
    <div className={cn('grid content-start gap-1', className)}>
      <label htmlFor={id} className={compact ? 'sr-only' : 'font-medium'}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-note`} role="alert" className="text-sm text-critical">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-note`} className="text-sm text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

const describe = (id: string, { error, hint }: FieldProps) => ({
  id,
  'aria-invalid': Boolean(error),
  'aria-describedby': error || hint ? `${id}-note` : undefined,
});

export function TextField({
  label,
  error,
  hint,
  compact,
  className,
  ...props
}: FieldProps & ComponentProps<'input'>) {
  const id = useId();
  const field = { label, error, hint, compact };
  return (
    <Wrapper id={id} {...field} className={className}>
      <input className={CONTROL} {...describe(id, field)} {...props} />
    </Wrapper>
  );
}

export function TextArea({
  label,
  error,
  hint,
  compact,
  className,
  ...props
}: FieldProps & ComponentProps<'textarea'>) {
  const id = useId();
  const field = { label, error, hint, compact };
  return (
    <Wrapper id={id} {...field} className={className}>
      <textarea
        rows={3}
        className={cn(CONTROL, 'h-auto py-2')}
        {...describe(id, field)}
        {...props}
      />
    </Wrapper>
  );
}

export type Option = readonly [value: string, label: string];

export function SelectField({
  label,
  error,
  hint,
  compact,
  className,
  options,
  empty,
  ...props
}: FieldProps & ComponentProps<'select'> & { options: readonly Option[]; empty?: string }) {
  const id = useId();
  const field = { label, error, hint, compact };
  return (
    <Wrapper id={id} {...field} className={className}>
      <select className={cn(CONTROL, 'pr-8')} {...describe(id, field)} {...props}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </Wrapper>
  );
}

export function CheckField({ label, ...props }: { label: ReactNode } & ComponentProps<'input'>) {
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-0.5 size-4 accent-primary" {...props} />
      <span>{label}</span>
    </label>
  );
}
