/** Unfunded, sandbox-only signing key/session. Never used by Privy or live APIs. */
const key = 'gambo.sandbox.session.v1';
export async function readSandboxStorage(): Promise<string | null> { return globalThis.localStorage.getItem(key); }
export async function writeSandboxStorage(value: string): Promise<void> { globalThis.localStorage.setItem(key, value); }
