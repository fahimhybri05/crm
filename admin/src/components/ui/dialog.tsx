'use client';

import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import type { ReactNode } from 'react';

/** A modal window. Its content mounts when it opens, so a form always starts fresh. */
export function Dialog({
  title,
  description,
  open,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Radix.Root open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content
          className="fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[min(34rem,calc(100vw-2rem))] -translate-1/2 gap-5 overflow-y-auto rounded-xl border bg-raised p-6 shadow-2xl"
          {...(!description && { 'aria-describedby': undefined })}
        >
          <div className="grid gap-1 pr-8">
            <Radix.Title>{title}</Radix.Title>
            {description && (
              <Radix.Description className="text-muted">{description}</Radix.Description>
            )}
          </div>
          <Radix.Close
            className="absolute top-5 right-5 rounded p-1 text-muted hover:bg-ground"
            aria-label="Close"
          >
            <X className="size-5" />
          </Radix.Close>
          {children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
