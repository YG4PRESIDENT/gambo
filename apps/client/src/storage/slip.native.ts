import * as SecureStore from 'expo-secure-store';

const pointerKey = 'gambo.slip.v1.pointer';
const chunkSize = 1500; // ASCII bytes, comfortably below older 2 KiB Keychain limits.
const maxChunks = 128;
type Pointer = { slot: 0 | 1; count: number };
function pointer(raw: string | null): Pointer | null {
  if (raw === null) return null;
  const value = JSON.parse(raw) as Pointer;
  if ((value.slot !== 0 && value.slot !== 1) || !Number.isInteger(value.count) || value.count < 1 || value.count > maxChunks) throw new Error('Saved slip pointer is invalid.');
  return value;
}
export function observeSlipChanges(_onChange: () => void): () => void { return () => undefined; }
export async function readSlipBytes(): Promise<string | null> {
  const current = pointer(await SecureStore.getItemAsync(pointerKey));
  if (!current) return null;
  const parts: string[] = [];
  for (let i = 0; i < current.count; i++) {
    const part = await SecureStore.getItemAsync(`gambo.slip.v1.${current.slot}.${i}`);
    if (part === null) throw new Error('Saved slip is incomplete. It was not restored.');
    parts.push(part);
  }
  return decodeURIComponent(parts.join(''));
}
/** Caller serializes writes. Commit pointer last; a crash cannot expose a half-written revision. */
export async function writeSlipBytes(value: string): Promise<void> {
  const encoded = encodeURIComponent(value);
  const count = Math.max(1, Math.ceil(encoded.length / chunkSize));
  if (count > maxChunks) throw new Error('Slip storage is full. This change was not saved.');
  const current = pointer(await SecureStore.getItemAsync(pointerKey));
  const slot = current?.slot === 0 ? 1 : 0;
  for (let i = 0; i < count; i++) await SecureStore.setItemAsync(`gambo.slip.v1.${slot}.${i}`, encoded.slice(i * chunkSize, (i + 1) * chunkSize), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  await SecureStore.setItemAsync(pointerKey, JSON.stringify({ slot, count }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}
