/** Intentionally no trading adapter, secrets, region overrides, or forwarding path. */
export async function POST() {
  return Response.json({
    code: 'LIVE_TRADING_NOT_CONNECTED',
    error: 'Gambo currently shares opinions only. Funding and real-money execution are not connected.',
  }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
}
