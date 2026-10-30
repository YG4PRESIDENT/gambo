import { clientSandboxMode } from '@gambo/core/execution-env';
const sandbox = clientSandboxMode(process.env.EXPO_PUBLIC_EXECUTION_ENV, process.env.EXPO_PUBLIC_SANDBOX_EXECUTION_MODE);
const key = sandbox ? 'gambo.sandbox.slip.v1' : 'gambo.slip.v1';
let observed: string | null | undefined;
/** Slips only: never store access tokens, signatures, balances or provider credentials here. */
export async function readSlipBytes(): Promise<string | null> {
  observed = globalThis.localStorage.getItem(key);
  if (observed === null && sandbox) {
    const original = globalThis.localStorage.getItem('gambo.slip.v1');
    if (original) {
      const value = JSON.parse(original);
      // Copy only a guest editor; never import real ownership, submissions or receipts.
      if (!value.synced && !value.pending) return JSON.stringify({ schema: 1, editor: value.editor, revisions: [], synced: null, pending: null, terminal: null });
    }
  }
  return observed;
}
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
