import { LoaderCircle } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const VARIANTS = {
  primary:
    'bg-gradient-to-b from-primary to-primary/88 text-on-primary shadow-[0_2px_10px_-2px_rgba(0,122,255,0.45),inset_0_1px_0_rgba(255,255,255,0.3)] hover:brightness-105',
  secondary:
    'border bg-glass-strong/80 backdrop-blur-md shadow-[inset_0_1px_0_var(--glass-highlight),0_1px_2px_rgba(0,0,0,0.05)] hover:bg-surface',
  quiet: 'text-primary hover:bg-primary/10',
  danger:
    'bg-gradient-to-b from-critical to-critical/90 text-white shadow-[0_2px_10px_-2px_rgba(215,0,21,0.35),inset_0_1px_0_rgba(255,255,255,0.25)] hover:brightness-105',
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
    'inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-3.5 font-semibold whitespace-nowrap transition-all duration-150 active:scale-[0.97] disabled:opacity-50 [&_svg]:size-4',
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
