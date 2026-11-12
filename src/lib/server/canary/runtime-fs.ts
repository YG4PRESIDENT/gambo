import 'server-only';
/** Local private operational files are runtime-only, NEVER build assets.
 * Next 16's documented ignored dynamic import prevents tracing arbitrary
 * private env/state paths (or the entire repo/ignored native Pods) into bundles.
 * This is a literal Node builtin, not an operator/caller-selected module. */
export function canaryRuntimeFS(){return import(/* webpackIgnore: true */ 'node:fs/promises');}
export function canaryRuntimePath(){return import(/* webpackIgnore: true */ 'node:path');}
