import 'server-only';
import { z } from '@gambo/core/validation';
import { fundingPlanSchema } from '@gambo/core/signing';
import { storedFundingPlanSchema } from '@gambo/core/funding';
import { fuelAssetSchema } from '@gambo/core/fuel-wallet';
export const fundingApprovalSchema = z.object({ id: z.uuid(), ownerId: z.uuid(), ownerDid: z.string().startsWith('did:privy:'), walletId: z.uuid(),
  decision: z.enum(['allow','deny']), purpose: z.enum(['wagering','fuel']), platform: z.enum(['web','native']), asset: fuelAssetSchema,
  providerAcceptanceRef: z.string().min(1).max(300), operatorEvidenceRef: z.string().min(1).max(300), sanctionsEvidenceRef: z.string().min(1).max(300), deploymentEvidenceRef: z.string().min(1).max(300), customerEligibilityRef: z.string().min(1).max(300),
  moneyOutAcceptanceRef: z.string().min(1).max(300), moneyOutOperationId: z.uuid(), plan: storedFundingPlanSchema, invocation: fundingPlanSchema,
  checkedAt: z.number().int().nonnegative(), expiresAt: z.number().int().nonnegative() }).strict();
