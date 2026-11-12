import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../api-v1';
import { createFinancialPolicy } from '../security/financial-policy';
import { autoSessionPolicyEnabled } from '../security/session-policy';
import { commerceAssessment } from '../fuel/commerce';
import type { MoneyOutPolicyAdapter } from './runtime';

export function createNodeMoneyOutPolicy(db:SupabaseClient):MoneyOutPolicyAdapter{
  const policy=createFinancialPolicy(db);
  return {async assess({actor,action,purpose,wallet,destination}){
    if (action === 'withdraw' && purpose === 'fuel_purchase') {
      if (!destination?.asset || !destination.platform || !destination.commerceAssessmentId) throw new ApiError(403,'FUEL_COMMERCE_EVIDENCE_REQUIRED','Review the exact compute pack and billing platform.');
      const fact = await commerceAssessment(db, actor, wallet, { asset: destination.asset, platform: destination.platform, assessmentId: destination.commerceAssessmentId });
      if (fact.recipient.toLowerCase() !== destination.recipient.toLowerCase() || fact.amountUnits !== destination.amountUnits) throw new ApiError(403,'FUEL_COMMERCE_BINDING_CHANGED','Exact merchant or price changed.');
      return { evidence: { ownerId: actor.id, action, decision: 'allow', checkedAt: fact.checkedAt, expiresAt: fact.expiresAt, source: 'server-policy-adapter' }, sponsorshipApprovalId: fact.sponsorshipApprovalId, minimumConfirmations: fact.minimumConfirmations };
    }
    const fact=await policy.assess(actor,action);
    if (fact.walletBinding?.walletId !== wallet.id) throw new ApiError(403,'POLICY_WALLET_BINDING_CHANGED','This purpose assessment belongs to another original wallet.');
    if (autoSessionPolicyEnabled()) return {
      evidence:{ownerId:actor.id,action,decision:fact.decision,checkedAt:fact.checkedAt,expiresAt:fact.expiresAt,source:'server-policy-adapter'},
      sponsorshipApprovalId:fact.sponsorshipApprovalId??undefined,minimumConfirmations:fact.minimumConfirmations,
    };
    const required=action==='read'?'read_money':purpose;
    if(!fact.purposes.some((value)=>value===required))throw new ApiError(403,'MONEY_PURPOSE_NOT_PERMITTED','This assessment does not permit the requested money purpose.');
    if (action === 'withdraw' && purpose === 'wrap_collateral_to_pusd') {
      const open=await policy.assess(actor,'open');
      const approved=fact.conversionApproval;
      if(open.walletBinding?.walletId!==wallet.id||open.country!==fact.country||!open.purposes.includes('wrap_collateral_to_pusd')
        ||!destination||!approved||approved.walletId!==wallet.id||approved.depositWallet.toLowerCase()!==wallet.depositWallet.toLowerCase()
        ||approved.recipient.toLowerCase()!==wallet.depositWallet.toLowerCase()||approved.recipient.toLowerCase()!==destination.recipient.toLowerCase()
        ||approved.amountUnits!==destination.amountUnits||approved.sourceAsset.toLowerCase()!==destination.asset?.toLowerCase())throw new ApiError(403,'CONVERSION_ACCEPTANCE_UNVERIFIED','Review the exact independently accepted source, deployment, amount and personal conversion route.');
    }
    if (action === 'withdraw' && purpose === 'unwrap_collateral_to_usdce') {
      const approved = fact.withdrawalDestination;
      if (!destination || !approved || approved.walletId !== wallet.id
        || approved.depositWallet.toLowerCase() !== wallet.depositWallet.toLowerCase()
        || approved.recipient.toLowerCase() !== destination.recipient.toLowerCase()
        || approved.amountUnits !== destination.amountUnits) throw new ApiError(403,'WITHDRAWAL_DESTINATION_NOT_VERIFIED','Review a supported withdrawal destination for this exact amount.');
    }
    return {evidence:{ownerId:actor.id,action,decision:fact.decision,checkedAt:fact.checkedAt,expiresAt:fact.expiresAt,source:'server-policy-adapter'},
      sponsorshipApprovalId:fact.sponsorshipApprovalId??undefined,minimumConfirmations:fact.minimumConfirmations,
      ...(purpose==='wrap_collateral_to_pusd'?{conversionApproval:fact.conversionApproval}: {})};
  }};
}
