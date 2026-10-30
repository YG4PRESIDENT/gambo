// Fixed local financial protocol tests must never reach a live provider. This
// guard runs BEFORE tsx/test imports; fixtures inject their recorded transports.
if (process.env.GAMBO_SOLO_OFFLINE_TEST !== 'true') throw new Error('Explicit isolated protocol-test mode required.');
globalThis.fetch = async () => { throw new Error('LIVE_NETWORK_FORBIDDEN_IN_SOLO_PROTOCOL_PROOF'); };
