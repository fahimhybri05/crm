'use client';

import type { ClientRequestOf, Endpoint, ResponseOf } from '@crm/contracts';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/feedback';
import { useAction } from '@/lib/api';

/** A button that opens a short form and saves it through one endpoint. */
export function RecordDialog<E extends Endpoint>({
  endpoint,
  button,
  variant = 'quiet',
  className,
  title,
  done,
  save,
  version,
  refresh = [],
  toRequest,
  onDone,
  children,
}: {
  endpoint: E;
  button: ReactNode;
  variant?: 'primary' | 'quiet';
  className?: string;
  title: string;
  /** Message after success, for example "Agent added". */
  done: string;
  /** Text of the save button. */
  save: string;
  version?: number;
  /** Query groups to refresh after saving, besides the endpoint's own. */
  refresh?: readonly string[];
  toRequest: (read: (name: string) => string | undefined, form: FormData) => ClientRequestOf<E>;
  /** Runs after a successful save, for example to open the new record. */
  onDone?: (result: ResponseOf<E>) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const action = useAction(endpoint, [endpoint.tag, ...refresh], (result) => {
    setOpen(false);
    toast.success(done);
    onDone?.(result);
  });
  const close = () => {
    setOpen(false);
    action.reset();
  };
  return (
    <>
      <Button variant={variant} className={className} onClick={() => setOpen(true)}>
        {button}
      </Button>
      <Dialog title={title} open={open} onClose={close}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
            action.mutate({
              request: toRequest(read, form),
              ...(version !== undefined && { version }),
            });
          }}
        >
          {children}
          <ErrorNotice error={action.error} />
          <Button type="submit" variant="primary" pending={action.isPending}>
            {save}
          </Button>
        </form>
      </Dialog>
    </>
  );
}
