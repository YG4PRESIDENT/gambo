import 'server-only';
import { importSPKI, jwtVerify } from 'jose';
import { z } from '@gambo/core/validation';
import { financialAssessmentSchema } from './financial-policy';
import { commerceAssessmentSchema } from '../fuel/commerce';
import { fundingApprovalSchema } from '../funding/approval';
import { walletSetupAssessmentSchema } from '../accounts/provision-policy';
const bodySchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('financial'), data: financialAssessmentSchema }).strict(),
  z.object({ kind: z.literal('commerce'), data: commerceAssessmentSchema }).strict(), z.object({ kind: z.literal('funding'), data: fundingApprovalSchema }).strict(), z.object({ kind: z.literal('wallet-setup'), data: walletSetupAssessmentSchema }).strict()]);
/** Independent issuer public key ONLY. Configuration cannot create an allow record.
 * The issuer itself must be genuinely authorized; this verifies provenance, not legal truth. */
export async function verifyIssuedAssessment(token: string, env: Readonly<Record<string,string|undefined>> = process.env) {
  if (token.length > 96000 || !env.GAMBO_POLICY_ISSUER_PUBLIC_KEY || !env.GAMBO_POLICY_ISSUER_ID) throw new Error('Named independent issuer verification is not configured.');
  const key = await importSPKI(env.GAMBO_POLICY_ISSUER_PUBLIC_KEY.replace(/\\n/g,'\n'),'ES256');
  const { payload } = await jwtVerify(token,key,{issuer:env.GAMBO_POLICY_ISSUER_ID,audience:'gambo-policy-ingestion',algorithms:['ES256'],typ:'gambo-assessment+jwt',requiredClaims:['sub','iat','exp','jti']});
  const id=z.uuid().parse(payload.jti),issued=z.number().int().nonnegative().parse(payload.iat),expires=z.number().int().parse(payload.exp),now=Date.now();
  if(issued>Math.floor(now/1000)+5||expires-issued>300||expires<=issued)throw new Error('Fresh bounded issuer statement required.');
  const body=bodySchema.parse(payload.assessment),data=body.data;
  if(payload.sub!==data.ownerId||data.checkedAt>now||data.expiresAt<=now||data.expiresAt-data.checkedAt>300000||now-data.checkedAt>300000)throw new Error('Issuer owner/scope/chronology mismatch.');
  if(body.kind==='financial'&&body.data.decision==='allow'&&!body.data.walletBinding)throw new Error('Exact owner DID and wallet binding required.');
  if(body.kind!=='financial'&&body.data.id!==id)throw new Error('Immutable issuer identity mismatch.');
  const times={checked_at:new Date(data.checkedAt).toISOString(),expires_at:new Date(data.expiresAt).toISOString()};
  if(body.kind==='financial')return {id,kind:body.kind,table:'gambo_financial_assessments' as const,row:{id,owner_id:data.ownerId,action:body.data.action,payload:body.data,...times}};
  if(body.kind==='commerce')return {id,kind:body.kind,table:'gambo_commerce_assessments' as const,row:{id,owner_id:data.ownerId,wallet_id:body.data.walletId,platform:body.data.platform,asset:body.data.asset,payload:body.data,...times}};
  if(body.kind==='wallet-setup')return {id,kind:body.kind,table:'gambo_wallet_setup_assessments' as const,row:{id,owner_id:data.ownerId,wallet_id:body.data.walletId,payload:body.data,...times}};
  return {id,kind:body.kind,table:'gambo_funding_assessments' as const,row:{id,owner_id:data.ownerId,wallet_id:body.data.walletId,purpose:body.data.purpose,platform:body.data.platform,amount_units:body.data.plan.maxDebitUnits,payload:body.data,...times}};
}
