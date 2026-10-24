/** Read-only interruption recovery. No signatures, submission bodies, or retry-purchase API. */
export type RecoveryPort = {
  invalidateReview(): void;
  refreshOwnedStatus(signal: AbortSignal): Promise<void>;
  refreshQuoteForReview?(signal: AbortSignal): Promise<void>;
};
export type RecoveryState = 'idle' | 'stale' | 'refreshing' | 'current' | 'unavailable';
export function createRecoveryController(onState: (state: RecoveryState) => void) {
  const ports = new Set<RecoveryPort>();
  let active = false;
  let disposed = false;
  let pending: AbortController | null = null;
  let generation = 0;
  function invalidate() {
    for (const port of ports) port.invalidateReview();
  }
  function cancel() { generation++; pending?.abort(); pending = null; }
  async function refresh() {
    if (!active || disposed || !ports.size) return;
    cancel();
    invalidate();
    const run = generation;
    const abort = new AbortController();
    pending = abort;
    abort.signal.addEventListener('abort', () => {
      if (run === generation && !disposed) { invalidate(); onState('unavailable'); }
    }, { once: true });
    const timeout = setTimeout(() => abort.abort(), 15000);
    onState('refreshing');
    try {
      // Status must resolve first: unknown prior submission is never another buy.
      await Promise.all([...ports].map((port) => port.refreshOwnedStatus(abort.signal)));
      if (abort.signal.aborted || run !== generation) return;
      await Promise.all([...ports].map((port) => port.refreshQuoteForReview?.(abort.signal)));
      if (!abort.signal.aborted && run === generation) onState('current');
    } catch {
      if (run === generation && !disposed) { invalidate(); onState('unavailable'); }
    } finally {
      clearTimeout(timeout);
      if (run === generation) {
        pending = null;
        if (abort.signal.aborted && !disposed) { invalidate(); onState('unavailable'); }
      }
    }
  }
  return {
    register(port: RecoveryPort) {
      if (disposed) return () => {};
      ports.add(port);
      port.invalidateReview();
      if (active) void refresh();
      return () => {
        cancel();
        ports.delete(port);
        port.invalidateReview();
        if (active && ports.size) void refresh();
        else if (!disposed) onState('idle');
      };
    },
    setActive(value: boolean) {
      if (disposed || value === active) return;
      active = value;
      cancel();
      invalidate();
      onState(ports.size ? 'stale' : 'idle');
      if (active) void refresh();
    },
    retry: refresh,
    dispose() { disposed = true; active = false; cancel(); invalidate(); ports.clear(); },
  };
}
