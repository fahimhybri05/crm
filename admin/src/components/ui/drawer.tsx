'use client';

import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import type { ReactNode } from 'react';

/** Floating macOS Liquid Glass slide-over inspector drawer. */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Radix.Root open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 bg-black/25 backdrop-blur-xs" />
        <Radix.Content
          aria-describedby={undefined}
          className="glass-elevated fixed inset-y-2 right-2 z-50 flex w-[min(33rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-[24px] border md:inset-y-3 md:right-3"
        >
          <header className="flex shrink-0 items-start justify-between gap-3 border-b bg-glass-subtle px-5 py-4 md:px-6">
            <div className="grid min-w-0 gap-1">
              <Radix.Title className="truncate text-lg leading-tight font-semibold">
                {title}
              </Radix.Title>
              {subtitle && <div className="text-xs text-muted">{subtitle}</div>}
              {headerExtra && <div className="mt-1">{headerExtra}</div>}
            </div>
            <Radix.Close
              className="shrink-0 rounded-full bg-black/[0.06] p-1.5 text-muted transition-colors hover:bg-black/[0.11] hover:text-ink dark:bg-white/[0.1] dark:hover:bg-white/[0.16]"
              aria-label="Close"
            >
              <X className="size-4.5" />
            </Radix.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 md:px-6 md:py-5">{children}</div>
          {footer && (
            <footer className="shrink-0 border-t bg-glass-subtle px-5 py-3.5 md:px-6">
              {footer}
            </footer>
          )}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
