import * as SecureStore from 'expo-secure-store';
const key = 'gambo.financial-reference.v1';
export function observeFinancialChanges(_onChange: () => void): () => void { return () => undefined; }
export async function readFinancialBytes(): Promise<string | null> { return SecureStore.getItemAsync(key); }
export async function writeFinancialBytes(value: string | null): Promise<void> {
  if (value === null) await SecureStore.deleteItemAsync(key);
  else {
    if (encodeURIComponent(value).length > 1500) throw new Error('Financial reference exceeds safe Keychain bounds.');
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  }
}
