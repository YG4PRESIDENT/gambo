import * as SecureStore from 'expo-secure-store';
const key = 'gambo.sandbox.session.v1';
export async function readSandboxStorage(): Promise<string | null> { return SecureStore.getItemAsync(key); }
export async function writeSandboxStorage(value: string): Promise<void> {
  if (value.length > 1800) throw new Error('Practice session storage is full.');
  await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}
