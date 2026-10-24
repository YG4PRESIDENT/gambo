import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogProvider } from '../src/lib/server/markets/catalog';
import { catalogResponse } from '../src/lib/server/markets/catalog-http';
import { normalizeGammaEvent } from '../src/lib/server/markets/gamma';
import type { MarketCatalog } from '../src/lib/domain/markets';
import { rawEvent } from './fixtures';

const sports = [{ sport: 'nfl', series: '12185' }, { sport: 'cfb', series: '12756' }, { sport: 'nba', series: '10345' }, { sport: 'epl', series: '999' }];
const fixedNow = Date.parse('2099-12-30T20:00:00Z');
function rawFor(seriesId: string, id = '101') {
  const competition = sports.find((sport) => sport.series === seriesId)!.sport;
  return { ...rawEvent(), id, series: [{ id: seriesId }], sport: { sport: competition }, slug: `${competition}-event-${id}` };
}
function mockUpstream(handler: (url: URL) => Response | Promise<Response>): typeof fetch {
  return (async (input) => handler(new URL(String(input)))) as typeof fetch;
}
function fixtureCatalog(): MarketCatalog {
  return { source: 'polymarket-gamma', priceKind: 'indicative', fetchedAt: new Date(fixedNow).toISOString(),
    coverage: { eventEndDateMin: new Date(fixedNow - 86_400_000).toISOString() },
    events: [normalizeGammaEvent(rawEvent(), { competition: 'nfl', seriesId: '12185' })!], unavailableCompetitions: [], truncatedCompetitions: [] };
}

test('provider fetches only allowed series and validates returned events again', async () => {
  const requested: string[] = [];
  const provider = createCatalogProvider({ fetcher: mockUpstream((url) => {
    if (url.pathname === '/sports') return Response.json(sports);
    const series = url.searchParams.get('series_id')!;
    requested.push(series);
    assert.equal(url.searchParams.get('end_date_min'), new Date(fixedNow - 86_400_000).toISOString());
    return Response.json([rawFor(series), rawFor('999', '999')]);
  }), now: () => fixedNow, pageSize: 3 });
  const catalog = await provider.getCatalog();
  assert.deepEqual(requested.sort(), ['10345', '12185', '12756']);
  assert.deepEqual(catalog.events.map((event) => event.competition), ['nfl', 'cfb', 'nba']);
  assert.ok(catalog.events.every((event) => event.id !== '999'));
  assert.equal(catalog.priceKind, 'indicative');
});

test('catalog cold loads are single-flight and expiration never returns an undisclosed stale cache', async () => {
  let clock = fixedNow;
  let calls = 0;
  let failed = false;
  const provider = createCatalogProvider({ now: () => clock, fetcher: mockUpstream((url) => {
    calls++;
    if (failed) return new Response('', { status: 503 });
    return Response.json(url.pathname === '/sports' ? sports : [rawFor(url.searchParams.get('series_id')!)]);
  }) });
  const [a, b] = await Promise.all([provider.getCatalog(), provider.getCatalog()]);
  assert.equal(a, b);
  assert.equal(calls, 4);
  await provider.getCatalog();
  assert.equal(calls, 4);
  clock += 30_001; failed = true;
  await assert.rejects(provider.getCatalog());
});

test('one unavailable league produces an explicit partial feed; a total outage throws', async () => {
  const provider = createCatalogProvider({ fetcher: mockUpstream((url) => {
    if (url.pathname === '/sports') return Response.json(sports);
    return url.searchParams.get('series_id') === '12756' ? new Response('', { status: 503 }) : Response.json([rawFor(url.searchParams.get('series_id')!)]);
  }) });
  assert.deepEqual((await provider.getCatalog()).unavailableCompetitions, ['cfb']);
  const failed = createCatalogProvider({ fetcher: mockUpstream(() => new Response('', { status: 503 })) });
  await assert.rejects(failed.getCatalog());
});

test('pagination has a work budget and declares truncation rather than pretending inventory is complete', async () => {
  const offsets: string[] = [];
  const provider = createCatalogProvider({ pageSize: 2, maxPages: 2, fetcher: mockUpstream((url) => {
    if (url.pathname === '/sports') return Response.json(sports);
    const offset = url.searchParams.get('offset')!; offsets.push(offset);
    const series = url.searchParams.get('series_id')!;
    return Response.json([rawFor(series, String(101 + Number(offset))), rawFor(series, String(102 + Number(offset)))]);
  }) });
  const catalog = await provider.getCatalog();
  assert.equal(offsets.length, 6);
  assert.equal(catalog.events.length, 12);
  assert.deepEqual(catalog.truncatedCompetitions, ['nfl', 'cfb', 'nba']);
  assert.ok(offsets.every((value) => value === '0' || value === '2'));
});

test('direct event lookup cannot bypass league scope, including spoofed slugs', async () => {
  let eventReads = 0;
  const provider = createCatalogProvider({ fetcher: mockUpstream((url) => {
    if (url.pathname === '/sports') return Response.json(sports);
    eventReads++;
    return Response.json({ ...rawFor('999'), slug: 'nfl-fake-event' });
  }) });
  assert.equal(await provider.getEvent('../secrets'), null);
  assert.equal(eventReads, 0);
  assert.equal(await provider.getEvent('101'), null);
});

test('ambiguous league-to-series metadata is unavailable, never guessed', async () => {
  const provider = createCatalogProvider({ fetcher: mockUpstream((url) => url.pathname === '/sports'
    ? Response.json([...sports, { sport: 'nfl', series: '123' }]) : Response.json([rawFor(url.searchParams.get('series_id')!)])) });
  assert.deepEqual((await provider.getCatalog()).unavailableCompetitions, ['nfl']);
});

test('catalog endpoint rejects out-of-scope, duplicate and unbounded queries before any upstream work', async () => {
  let calls = 0;
  for (const query of ['competition=epl', 'competition=nfl&competition=epl', 'limit=101', 'offset=-1', 'upstream=https://evil.test', 'q=' + 'a'.repeat(161)]) {
    const response = await catalogResponse(new Request(`http://localhost/api/catalog?${query}`), async () => { calls++; return fixtureCatalog(); });
    assert.equal(response.status, 400, query);
  }
  assert.equal(calls, 0);
});

test('catalog response is bounded, searchable, no-store and cannot be mistaken for an executable quote', async () => {
  const catalog = fixtureCatalog();
  const event = catalog.events[0]!;
  const data = { ...catalog, events: [event, { ...event, id: '999', competition: 'epl' }] };
  const response = await catalogResponse(new Request('http://localhost/api/catalog?competition=nfl&q=Broncos&limit=1'), async () => data);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.markets.length, 1);
  assert.equal(body.events.length, 1);
  assert.equal(body.total, 1);
  assert.equal(body.priceKind, 'indicative');
  assert.equal(body.quote, undefined);
  assert.equal(body.grossReturn, undefined);
  assert.equal(body.events[0].markets, undefined);
});

test('catalog endpoint returns 503 on provider failure rather than seeded games', async () => {
  const response = await catalogResponse(new Request('http://localhost/api/catalog'), async () => { throw new Error('private upstream details'); });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'CATALOG_UNAVAILABLE');
  assert.equal(body.markets, undefined);
  assert.doesNotMatch(JSON.stringify(body), /private upstream/);
});
