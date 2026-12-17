'use client';

import { ArrowDown, ArrowUp, GripVertical, Lock, RotateCcw, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';

export interface ColumnSettingItem {
  colId: string;
  headerName: string;
  visible: boolean;
  lockVisible?: boolean;
}

export function ColumnSettingsDialog({
  open,
  items,
  onClose,
  onApply,
  onReset,
}: {
  open: boolean;
  items: readonly ColumnSettingItem[];
  onClose: () => void;
  onApply: (next: ColumnSettingItem[]) => void;
  onReset: () => void;
}) {
  return (
    <Dialog title="Column Settings" open={open} onClose={onClose}>
      <ColumnSettingsBody items={items} onClose={onClose} onApply={onApply} onReset={onReset} />
    </Dialog>
  );
}

function ColumnSettingsBody({
  items,
  onClose,
  onApply,
  onReset,
}: {
  items: readonly ColumnSettingItem[];
  onClose: () => void;
  onApply: (next: ColumnSettingItem[]) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState<ColumnSettingItem[]>(() => items.map((item) => ({ ...item })));
  const [search, setSearch] = useState('');
  const [dragColId, setDragColId] = useState<string | null>(null);
  const [dropColId, setDropColId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const query = search.trim().toLowerCase();
  const displayed = query
    ? draft.filter((item) => item.headerName.toLowerCase().includes(query))
    : draft;
  const visibleCount = draft.filter((item) => item.visible).length;

  const moveById = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    setDraft((prev) => {
      const fromIndex = prev.findIndex((item) => item.colId === fromId);
      const toIndex = prev.findIndex((item) => item.colId === toId);
      if (fromIndex === -1 || toIndex === -1) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      if (!moved) return prev;
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.length) return;
    setDraft((prev) => {
      const copy = [...prev];
      const current = copy[index];
      const neighbor = copy[target];
      if (!current || !neighbor) return prev;
      copy[index] = neighbor;
      copy[target] = current;
      return copy;
    });
  };

  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="quiet"
            className="h-8 px-2.5 text-xs"
            onClick={() => setDraft((prev) => prev.map((item) => ({ ...item, visible: true })))}
          >
            Select All
          </Button>
          <Button
            variant="quiet"
            className="h-8 px-2.5 text-xs"
            onClick={() => setConfirmReset(true)}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Reset to Default
          </Button>
        </div>

        <div className="grid gap-2 border-b pb-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              type="search"
              aria-label="Search columns"
              placeholder="Search columns"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 w-full rounded-lg border bg-surface/80 pr-3 pl-8 text-sm backdrop-blur-xs placeholder:text-muted focus:border-primary focus:bg-surface focus:ring-3 focus:ring-primary/15"
            />
          </div>
          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              Visible: {visibleCount} / {draft.length}
            </span>
            <span>{query ? 'Clear search to reorder' : 'Drag or use arrows to reorder'}</span>
          </div>
        </div>

        <div className="grid max-h-72 gap-1 overflow-y-auto pr-1">
          {displayed.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">No columns match your search</p>
          ) : (
            displayed.map((setting, idx) => {
              const canReorder = !query;
              const isDropTarget = dropColId === setting.colId && dragColId !== setting.colId;
              return (
                <div
                  key={setting.colId}
                  draggable={canReorder}
                  onDragStart={() => setDragColId(setting.colId)}
                  onDragOver={(event) => {
                    if (!canReorder) return;
                    event.preventDefault();
                    setDropColId(setting.colId);
                  }}
                  onDragLeave={() => {
                    if (dropColId === setting.colId) setDropColId(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragColId) moveById(dragColId, setting.colId);
                    setDragColId(null);
                    setDropColId(null);
                  }}
                  onDragEnd={() => {
                    setDragColId(null);
                    setDropColId(null);
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded-md border border-transparent px-2 py-1.5 transition-colors hover:bg-ground',
                    canReorder && 'cursor-grab',
                    isDropTarget && 'border-dashed border-primary bg-selected/40',
                  )}
                >
                  <GripVertical
                    className={cn('size-4 shrink-0 text-muted', !canReorder && 'opacity-25')}
                    aria-hidden
                  />
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={setting.visible}
                      disabled={Boolean(setting.lockVisible)}
                      onChange={(event) =>
                        setDraft((prev) =>
                          prev.map((item) =>
                            item.colId === setting.colId
                              ? { ...item, visible: event.target.checked }
                              : item,
                          ),
                        )
                      }
                    />
                    <span className="truncate text-sm">{setting.headerName}</span>
                  </label>
                  {setting.lockVisible && (
                    <Lock className="size-3.5 shrink-0 text-muted" aria-label="Always visible" />
                  )}
                  {canReorder && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`Move ${setting.headerName} up`}
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        className="rounded p-1 text-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                      >
                        <ArrowUp className="size-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${setting.headerName} down`}
                        disabled={idx === displayed.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        className="rounded p-1 text-muted hover:bg-surface hover:text-ink disabled:opacity-30"
                      >
                        <ArrowDown className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-end gap-2 border-t pt-3">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            Submit
          </Button>
        </div>
      </div>

      <Dialog
        title="Reset table settings?"
        description="This restores the default column order, visibility, widths, and row density."
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmReset(false);
              onReset();
              onClose();
            }}
          >
            Reset
          </Button>
        </div>
      </Dialog>
    </>
  );
}
