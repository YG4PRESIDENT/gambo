import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
export async function migrationManifest(root = process.cwd()) {
  const folder=join(root,'supabase/migrations'),names=(await readdir(folder)).filter((name)=>/^\d+_[a-z0-9_]+\.sql$/.test(name)).sort();
  return Promise.all(names.map(async(name)=>{const sql=await readFile(join(folder,name),'utf8');return {name,sha256:createHash('sha256').update(sql).digest('hex'),sql};}));
}
export function migrationHistoryMatches(expected, actual) {
  return Array.isArray(actual)&&actual.length===expected.length&&expected.every((row)=>actual.some((a)=>a.name===row.name&&a.sha256===row.sha256));
}
