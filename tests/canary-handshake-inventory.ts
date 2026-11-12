// Public first-party Gamma projections captured for this pass, NOT live/model acceptance evidence.
// /sports: nba -> 10345, nfl -> 12185. /events?series_id=...&active=true&closed=false&limit=2&order=endDate&ascending=false
// Prices omitted: neither the recorded test nor parse asserts an executable quote.
export const recordedCatalogNow = Date.parse('2026-11-02T02:42:19Z');
export const recordedGammaSports = [{ sport: 'nba', series: '10345' }, { sport: 'nfl', series: '12185' }];
export const recordedGammaEvents = {
  '10345': [{ id: '1293084', title: 'Thunder vs. Kings', slug: 'nba-okc-sac-2026-11-15', active: true, closed: false,
    startTime: '2026-11-16T02:00:00Z', series: [{ id: '10345' }], sport: { sport: 'nba' }, markets: [{
      id: '6509640', question: 'Thunder vs. Kings', slug: 'nba-okc-sac-2026-11-15', version: 'v1', active: true, closed: false,
      enableOrderBook: true, acceptingOrders: true, sportsMarketType: 'moneyline', comboStatus: 'enabled',
      conditionId: '0x45efddb3e98e41f6ad47b4dcdb19b15026d57d5e469284f273a3860d2125d102',
      description: 'In the upcoming NBA game between Thunder and Kings, originally scheduled for Sunday, November 15, 2026 at 9:00 PM ET (as of creation of the first market related to the event):\nIf the Thunder win, the market will resolve to "Thunder".\nIf the Kings win, the market will resolve to "Kings".\nIf this market\'s outcome was definitively determined under its rules by the listed resolution sources before abandonment, that outcome will stand. Otherwise, the following no-result provisions apply. If the game is canceled, does not start by Tuesday, November 17, 2026, 11:59 PM ET, or is abandoned with no official result by that time, this market will resolve 50-50.\nThe result will be determined based on the final score including any overtime periods.',
      outcomes: '["Thunder", "Kings"]',
      clobTokenIds: '["22887021003809681753974689511242589140190914007850836973082740040299646802493", "85116850021344247416425269837313532509087931411983403193976298587249477784141"]',
      positionIds: ['520926488938431970888473667947258724157392694514472441102316750585255165952', '520926488938431970888473667947258724157392694514472441102316750585255165953'],
    }] }],
  '12185': [{ id: '1282887', title: 'Colts vs. Texans', slug: 'nfl-ind-hou-2026-11-20', active: true, closed: false,
    startTime: '2026-11-20T01:15:00Z', series: [{ id: '12185' }], sport: { sport: 'nfl' }, markets: [{
      id: '6417673', question: 'Colts vs. Texans', slug: 'nfl-ind-hou-2026-11-20', version: 'v1', active: true, closed: false,
      enableOrderBook: true, acceptingOrders: true, sportsMarketType: 'moneyline', comboStatus: 'enabled',
      conditionId: '0x8fea0f418f6acf73de54f3652e4a7c9644e6d2c13819ad3fef90e6ea74270587',
      description: 'In the upcoming NFL football game between Colts and Texans, originally scheduled for Thursday, November 19, 2026 at 8:15 PM ET (as of creation of the first market related to the event):\nThis market will resolve to "Colts" if Colts win the game.\nThis market will resolve to "Texans" if Texans win the game.\nOvertime is included if played.\nIf the game ends in a tie, this market will resolve 50-50.\nIf this market\'s outcome was definitively determined under its rules by the listed resolution sources before abandonment, that outcome will stand. Otherwise, the following no-result provisions apply. If the game is canceled, does not start by Saturday, November 21, 2026, 11:59 PM ET, or is abandoned with no official result by that time, this market will resolve 50-50.',
      outcomes: '["Colts", "Texans"]',
      clobTokenIds: '["2703440718914095008414660181610728429353223144081453500645607458589715883196", "56249705197141336365169717147184987431611205771767093682031417224363818197448"]',
      positionIds: ['574051532585109070881897249717936655888291503270496387602141188436080459776', '574051532585109070881897249717936655888291503270496387602141188436080459777'],
    }] }],
};
export const meteredEnv = { AI_USE_CASE_APPROVAL_REF: 'recorded-use-case-ref', AI_ACCOUNT_APPROVAL_REF: 'recorded-account-ref', AI_SPEND_APPROVAL_REF: 'recorded-spend-ref',
  GAMBO_CANARY_METERED_PARSE_COST_OPT_IN: 'true', GAMBO_CANARY_PARSE_CONTEXT_REF: 'recorded-nfl-nba-exact-moneyline-context-ref',
  GAMBO_CANARY_DATABASE_TARGET: 'abcdefghijklmnopqrst.supabase.co', GAMBO_CANARY_MODEL_SLOT: 'primary', AI_DAILY_REQUEST_LIMIT: '10', AI_MINUTE_REQUEST_LIMIT: '2' };
export const recordedOutput = { clauses: [
  { clauseId: 'clause-1', candidateId: '1282887:6417673:0', side: 'YES', question: null },
  { clauseId: 'clause-2', candidateId: '1293084:6509640:0', side: 'YES', question: null },
], recommendedMode: 'COMBO', commentary: 'Review exact rules and fresh price before your decision.' };
export const modelEnvelope = (output: unknown = recordedOutput) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] });
