import { useSyncExternalStore } from 'react';
import { advanceFinancialMarker, financialMarkerSchema, sameFinancialOperation, type FinancialMarker } from '@gambo/core/financial-recovery';
import { observeFinancialChanges, readFinancialBytes, writeFinancialBytes } from '../storage/financial';

type Snapshot = { ready: boolean; marker: FinancialMarker | null; error: string };
let snapshot: Snapshot = { ready: false, marker: null, error: '' };
let loading: Promise<void> | null = null;
let observing = false;
let writes = Promise.resolve();
const listeners = new Set<() => void>();
function publish(patch: Partial<Snapshot>) { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener(); }
export function getFinancialReference(): Snapshot { return snapshot; }
export function hydrateFinancialReference(): Promise<void> {
  if (!observing) {
    observing = true;
    observeFinancialChanges(() => { loading = null; void hydrateFinancialReference(); });
  }
  if (!loading) loading = (async () => {
    try { const bytes = await readFinancialBytes(); publish({ ready: true, marker: bytes === null ? null : financialMarkerSchema.parse(JSON.parse(bytes)), error: '' }); }
    catch { publish({ ready: false, error: 'The original wallet reference could not be restored. Do not start another sale or transfer.' }); loading = null; }
  })();
  return loading;
}
function serialize(work: () => Promise<void>): Promise<void> {
  const next = writes.then(work); writes = next.catch(() => undefined); return next;
}
export function rememberFinancialReference(raw: FinancialMarker): Promise<void> {
  return serialize(async () => {
    await hydrateFinancialReference();
    if (!snapshot.ready) throw new Error(snapshot.error);
    const marker = advanceFinancialMarker(snapshot.marker, raw);
    await writeFinancialBytes(JSON.stringify(marker)); publish({ marker, error: '' });
  });
}
/** Caller MUST independently read the same original operation and verify terminal
 * filled/confirmed/unused-revoked status immediately before explicit dismissal. */
export function dismissFinancialReference(expected: FinancialMarker): Promise<void> {
  return serialize(async () => {
    if (!snapshot.ready || !snapshot.marker || !sameFinancialOperation(snapshot.marker, expected)) throw new Error('Original operation changed. Nothing was dismissed.');
    await writeFinancialBytes(null); publish({ marker: null, error: '' });
  });
}
export function useFinancialReference(): Snapshot {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getFinancialReference, getFinancialReference);
}
