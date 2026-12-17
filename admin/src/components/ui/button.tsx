import { LoaderCircle } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const VARIANTS = {
  primary: 'bg-primary text-on-primary hover:opacity-90',
  secondary: 'border bg-surface hover:bg-ground',
  quiet: 'text-primary hover:bg-selected',
  danger: 'bg-critical text-surface hover:opacity-90',
};

export function Button({
  variant = 'secondary',
  pending = false,
  asChild = false,
  className,
  children,
  disabled,
  ...props
}: ComponentProps<'button'> & {
  variant?: keyof typeof VARIANTS;
  pending?: boolean;
  asChild?: boolean;
}) {
  const classes = cn(
    'inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md px-3.5 font-semibold whitespace-nowrap disabled:opacity-50 [&_svg]:size-4',
    VARIANTS[variant],
    className,
  );
  if (asChild) {
    return (
      <Slot.Root className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      disabled={disabled || pending}
      aria-busy={pending}
      {...props}
    >
      {pending && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
