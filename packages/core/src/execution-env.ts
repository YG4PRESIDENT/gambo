export type ExecutionEnvironment = 'sandbox' | 'live';
/** Mode selects a realm, never permission to spend. Invalid/conflicting values fail closed. */
export function executionEnvironment(env: Readonly<Record<string, string | undefined>>): ExecutionEnvironment {
  const mode = env.EXECUTION_ENV;
  if (mode !== undefined && mode !== 'live' && mode !== 'sandbox') throw new Error('EXECUTION_ENV must be sandbox or live.');
  const legacy = env.SANDBOX_EXECUTION_MODE;
  if (legacy !== undefined && !['true', 'false'].includes(legacy)) throw new Error('Invalid legacy Sandbox configuration.');
  if (mode && legacy !== undefined && (mode === 'sandbox') !== (legacy === 'true')) throw new Error('Execution realm configuration conflicts.');
  return mode ?? (legacy === 'true' ? 'sandbox' : 'live');
}
export function clientSandboxMode(mode?: string, legacy?: string): boolean {
  return executionEnvironment({ EXECUTION_ENV: mode, SANDBOX_EXECUTION_MODE: legacy }) === 'sandbox';
}
