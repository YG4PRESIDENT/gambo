const key = 'gambo.financial-reference.v1';
let observed: string | null | undefined;
export async function readFinancialBytes(): Promise<string | null> {
  observed = globalThis.localStorage.getItem(key); return observed;
}
export function observeFinancialChanges(onChange: () => void): () => void {
  const listener = (event: StorageEvent) => { if (event.storageArea === globalThis.localStorage && (event.key === key || event.key === null)) onChange(); };
  globalThis.addEventListener('storage', listener);
  return () => globalThis.removeEventListener('storage', listener);
}
export async function writeFinancialBytes(value: string | null): Promise<void> {
  if (value !== null && value.length > 1500) throw new Error('Financial reference exceeds safe storage bounds.');
  if (observed === undefined || globalThis.localStorage.getItem(key) !== observed) throw new Error('Another tab changed the original operation. Refresh its status; do not sign again.');
  if (value === null) globalThis.localStorage.removeItem(key); else globalThis.localStorage.setItem(key, value);
  observed = value;
}
