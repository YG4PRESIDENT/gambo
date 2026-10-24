const key = 'gambo.slip.v1';
let observed: string | null | undefined;
/** Slips only: never store access tokens, signatures, balances or provider credentials here. */
export async function readSlipBytes(): Promise<string | null> { observed = globalThis.localStorage.getItem(key); return observed; }
export function observeSlipChanges(onChange: () => void): () => void {
  const listener = (event: StorageEvent) => { if (event.storageArea === globalThis.localStorage && (event.key === key || event.key === null)) onChange(); };
  globalThis.addEventListener('storage', listener);
  return () => globalThis.removeEventListener('storage', listener);
}
export async function writeSlipBytes(value: string): Promise<void> {
  if (encodeURIComponent(value).length > 192000) throw new Error('Slip storage is full. This change was not saved.');
  if (observed === undefined || globalThis.localStorage.getItem(key) !== observed) throw new Error('Another browser tab changed this slip. Close the other tab and restore before continuing.');
  globalThis.localStorage.setItem(key, value);
  observed = value;
}
