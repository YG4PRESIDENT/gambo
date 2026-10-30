import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { z } from '@gambo/core/validation';
import { informationalReferenceLabel } from '@gambo/core/supertake';
import { unitsSchema } from '@gambo/core/money';
import { apiV1Request } from '../../api';
const schema = z.object({ comparison_mode: z.literal('INFORMATIONAL_BENCHMARK'), references: z.array(z.object({ askPpm: unitsSchema, observedAt: z.iso.datetime(), rulesDiffer: z.literal(true) })).max(2) });
/** Optional public read; no login, purchase review, quote replacement or financial authority. */
export function InformationalMarketReference({ leg }: { leg: { eventId: string; marketId: string; outcomeIndex: number } }) {
  const key = `${leg.eventId}:${leg.marketId}:${leg.outcomeIndex}`;
  const [value, setValue] = useState<{ key: string; price: string; at: number } | null>(null), [clock, setClock] = useState(Date.now);
  const price = value?.key === key && clock >= value.at && clock - value.at < 15000 ? value.price : null;
  useEffect(() => {
    const abort = new AbortController();
    const read = async () => { try {
      const result = schema.parse(await apiV1Request(`/api/v1/reference?eventId=${encodeURIComponent(leg.eventId)}&marketId=${encodeURIComponent(leg.marketId)}&outcomeIndex=${leg.outcomeIndex}`, { signal: abort.signal }));
      const fresh = result.references.find((r) => Date.now() >= Date.parse(r.observedAt) && Date.now() - Date.parse(r.observedAt) < 15000);
      if (!abort.signal.aborted) { setValue(fresh ? { key, price: fresh.askPpm, at: Date.parse(fresh.observedAt) } : null); setClock(Date.now()); }
    } catch { if (!abort.signal.aborted) setValue(null); } };
    void read(); const timer = setInterval(() => void read(), 15000);
    const expiry = setInterval(() => setClock(Date.now()), 1000);
    return () => { abort.abort(); clearInterval(timer); clearInterval(expiry); };
  }, [key, leg.eventId, leg.marketId, leg.outcomeIndex]);
  return price ? <Text style={{ color: '#526958', fontSize: 11 }}>{informationalReferenceLabel(price)}</Text> : null;
}
