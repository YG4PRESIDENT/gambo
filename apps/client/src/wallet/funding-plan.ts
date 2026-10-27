import type { FundingPlan } from '@gambo/core/signing';
import { apiV1Request } from '../api';
import type { FundingPlanResolver } from './context';

/** Never reconstruct a funding destination from the connected EOA or modal input.
 * The server must revalidate this owned platform invocation, including conversion
 * and money-out acceptance. Current unconfigured runtime returns FUNDING_NOT_READY. */
export const loadServerFundingPlan: FundingPlanResolver = async (id, token, platform) => {
  const result = await apiV1Request<{ invocation: FundingPlan }>(`/api/v1/funding?planId=${encodeURIComponent(id)}&platform=${platform}`, { token });
  return result.invocation;
};
