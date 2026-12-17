'use client';

import { useSyncExternalStore } from 'react';

export type TableDensity = 'compact' | 'comfortable' | 'spacious';
export type PaginationMode = 'scroll' | 'pages';

export interface StoredGridState {
  columnOrder?: string[];
  columnVisibility?: Record<string, boolean>;
  columnSizing?: Record<string, number>;
  density?: TableDensity;
  paginationMode?: PaginationMode;
  columnSchemaHash: string;
}

const STORAGE_PREFIX = 'crm-grid:';
const listeners = new Set<() => void>();
const snapshotCache = new Map<string, { raw: string | null; parsed: StoredGridState | null }>();

export function computeSchemaHash(colIds: readonly string[]): string {
  let hash = 2166136261;
  const input = colIds.join('|');
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function keyOf(gridId: string): string {
  return `${STORAGE_PREFIX}${gridId}`;
}

function emitChange(): void {
  for (const listener of listeners) listener();
}

export function subscribeGridState(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(STORAGE_PREFIX)) {
      snapshotCache.clear();
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

function getGridSnapshot(gridId: string | undefined, schemaHash: string): StoredGridState | null {
  if (!gridId || typeof window === 'undefined') return null;
  const storageKey = keyOf(gridId);
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
  const cacheKey = `${storageKey}:${schemaHash}`;
  const cached = snapshotCache.get(cacheKey);
  if (cached && cached.raw === raw) return cached.parsed;

  let parsed: StoredGridState | null = null;
  if (raw) {
    try {
      const candidate = JSON.parse(raw) as Partial<StoredGridState>;
      if (candidate && candidate.columnSchemaHash === schemaHash) {
        parsed = {
          columnSchemaHash: schemaHash,
          ...(Array.isArray(candidate.columnOrder) && { columnOrder: candidate.columnOrder }),
          ...(candidate.columnVisibility && { columnVisibility: candidate.columnVisibility }),
          ...(candidate.columnSizing && { columnSizing: candidate.columnSizing }),
          ...(candidate.density && { density: candidate.density }),
          ...(candidate.paginationMode && { paginationMode: candidate.paginationMode }),
        };
      }
    } catch {
      parsed = null;
    }
  }
  snapshotCache.set(cacheKey, { raw, parsed });
  return parsed;
}

export function saveGridState(gridId: string | undefined, state: StoredGridState): void {
  if (!gridId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(keyOf(gridId), JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
  snapshotCache.clear();
  emitChange();
}

export function clearGridState(gridId: string | undefined): void {
  if (!gridId || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(keyOf(gridId));
  } catch {
    // Ignore storage failures.
  }
  snapshotCache.clear();
  emitChange();
}

export function useStoredGridState(
  gridId: string | undefined,
  schemaHash: string,
): StoredGridState | null {
  return useSyncExternalStore(
    subscribeGridState,
    () => getGridSnapshot(gridId, schemaHash),
    () => null,
  );
}
