import type { Migration } from './lib/migrations.mjs';
export function namedDatabaseTarget(env: Readonly<Record<string,string|undefined>>, target?: string, confirmation?: string): Record<string,string>;
export function migrationSql(manifest: readonly Migration[]): string;
