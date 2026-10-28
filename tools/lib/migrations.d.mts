export type Migration = { name: string; sha256: string; sql: string };
export function migrationManifest(root?: string): Promise<Migration[]>;
export function migrationHistoryMatches(expected: readonly Pick<Migration,'name'|'sha256'>[], actual: unknown): boolean;
