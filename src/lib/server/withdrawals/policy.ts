import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../api-v1';
import { createFinancialPolicy } from '../security/financial-policy';
import type { MoneyOutPolicyAdapter } from './runtime';

export function createNodeMoneyOutPolicy(db:SupabaseClient):MoneyOutPolicyAdapter{
  const policy=createFinancialPolicy(db);
  return {async assess({actor,action,purpose}){
    const fact=await policy.assess(actor,action);
    const required=action==='read'?'read_money':purpose;
    if(!fact.purposes.some((value)=>value===required))throw new ApiError(403,'MONEY_PURPOSE_NOT_PERMITTED','This assessment does not permit the requested money purpose.');
    return {evidence:{ownerId:actor.id,action,decision:fact.decision,checkedAt:fact.checkedAt,expiresAt:fact.expiresAt,source:'server-policy-adapter'},
      sponsorshipApprovalId:fact.sponsorshipApprovalId??undefined,minimumConfirmations:fact.minimumConfirmations};
  }};
}
