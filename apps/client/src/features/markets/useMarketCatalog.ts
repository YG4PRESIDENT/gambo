import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { catalogEventSchema, catalogMarketSchema, type CatalogMarket, type PhaseOneCompetition } from '@gambo/core/markets';
import { apiRequest, apiV1Request } from '../../api';
import { useSandbox } from '../../sandbox/SandboxProvider';

type Summary = { id: string; title: string; startsAt: string | null };
export function useMarketCatalog(league: PhaseOneCompetition, query = '', attempt = 0, sourceOverride?: 'live' | 'practice') {
  const sandbox = useSandbox(), sourceAdapter = useRef(sandbox);
  useLayoutEffect(() => { sourceAdapter.current = sandbox; });
  const [data, setData] = useState<{ key: string; markets: CatalogMarket[]; events: Summary[]; source: string } | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const source = sourceOverride ?? sandbox.source;
  const key = `${sandbox.enabled}:${source}:${league}:${query}:${attempt}`;
  useEffect(() => {
    if (sandbox.enabled && !sandbox.ready) return;
    const abort = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true); setError('');
    void (async () => {
      try {
        const params = new URLSearchParams({ competition: league, ...(query ? { q: query } : {}) });
        const result = sandbox.enabled
          ? await apiV1Request<{ markets: unknown; events: unknown; source: string }>(`/api/v1/sandbox/catalog?${params}&source=${source}`, { signal: abort.signal })
          : await apiRequest(`/api/catalog?${params}&limit=25`, { signal: abort.signal });
        const markets = catalogMarketSchema.array().parse(result.markets);
        const events = catalogEventSchema.omit({ markets: true }).array().parse(result.events ?? []);
        if (!abort.signal.aborted) {
          setData({ key, markets, events, source: result.source });
          if (sandbox.enabled && !sourceOverride && result.source === 'practice' && sandbox.source !== 'practice') sourceAdapter.current.setSource('practice');
        }
      } catch { if (!abort.signal.aborted) setError('Couldn’t load markets. Try again.'); }
      finally { if (!abort.signal.aborted) setLoading(false); }
    })();
    return () => abort.abort();
  }, [key, league, query, sandbox.enabled, sandbox.ready, sandbox.source, source, sourceOverride]);
  return { markets: data?.key === key ? data.markets : [], events: data?.key === key ? data.events : [], source: data?.key === key ? data.source : '', loading, error };
}
