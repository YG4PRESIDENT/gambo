import 'server-only';
import { createPublicClient, erc20Abi, http, keccak256, parseAbi } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { COLLATERAL_OFFRAMP, POLYGON_COLLATERAL, POLYGON_USDCE,
  collateralUnwrapTermsSchema, type CollateralUnwrapTerms } from '@gambo/core/collateral-offramp';
import { positiveUnitsSchema } from '@gambo/core/money';
import { moneyAddressSchema } from '@gambo/core/funding';
import { z } from '@gambo/core/validation';
import { ApiError } from '../api-v1';

// Registry's UUPS implementation. Upgrades require a reviewed integration change,
// not silent adoption of whatever implementation an RPC currently returns.
const COLLATERAL_IMPLEMENTATION = '0xCe84E053301A82937F90ee2C2c1889cAb1db25dE';
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const abi = parseAbi(['function COLLATERAL_TOKEN() view returns (address)', 'function USDCE() view returns (address)',
  'function VAULT() view returns (address)', 'function rolesOf(address) view returns (uint256)',
  'function paused(address) view returns (bool)']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Read-only route verification. This never supplies identity, permission,
 * recipient acceptance, sponsorship or a signature; those remain separate.
 * Source ABI: ctf-exchange-v2@ccc0596074f4dfd62c944fbca4de252893b82b4b.
 */
export async function readVerifiedCollateralUnwrap(recipient: string, units: string, expected?: CollateralUnwrapTerms,
  now = Date.now()): Promise<CollateralUnwrapTerms> {
  const amountUnits = positiveUnitsSchema.parse(units), destination = moneyAddressSchema.parse(recipient);
  const { rpc } = z.object({ chainId: z.literal(137), rpc: z.url() }).parse(production);
  if (new URL(rpc).protocol !== 'https:') throw new Error('Pinned Polygon RPC required.');
  const client = createPublicClient({ chain: polygon, transport: http(rpc, { retryCount: 0, timeout: 8000 }) });
  if (await client.getChainId() !== 137) throw new Error('Unwrap chain mismatch.');
  const block = await client.getBlock({ blockTag: 'latest' });
  const age = now - Number(block.timestamp) * 1000;
  if (!block.hash || age < -5000 || age > 30000) throw new ApiError(503, 'UNWRAP_ROUTE_UNAVAILABLE', 'The withdrawal route could not be refreshed.');
  const blockNumber = block.number;
  const [collateral, asset, vault, roles, paused, implementation, offrampCode, outputCode] = await Promise.all([
    client.readContract({ address: COLLATERAL_OFFRAMP, abi, functionName: 'COLLATERAL_TOKEN', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: 'USDCE', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: 'VAULT', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: 'rolesOf', args: [COLLATERAL_OFFRAMP], blockNumber }),
    client.readContract({ address: COLLATERAL_OFFRAMP, abi, functionName: 'paused', args: [POLYGON_USDCE], blockNumber }),
    client.getStorageAt({ address: POLYGON_COLLATERAL, slot: IMPLEMENTATION_SLOT, blockNumber }),
    client.getCode({ address: COLLATERAL_OFFRAMP, blockNumber }), client.getCode({ address: POLYGON_USDCE, blockNumber }),
  ]);
  if (!same(collateral, POLYGON_COLLATERAL) || !same(asset, POLYGON_USDCE) || paused || (roles & 2n) !== 2n
    || !implementation || !same(`0x${implementation.slice(-40)}`, COLLATERAL_IMPLEMENTATION)
    || !offrampCode || offrampCode === '0x' || !outputCode || outputCode === '0x') {
    throw new ApiError(503, 'UNWRAP_ROUTE_UNAVAILABLE', 'The supported withdrawal route is unavailable.');
  }
  const [implementationCode, balance, allowance, decimals, canonical] = await Promise.all([
    client.getCode({ address: COLLATERAL_IMPLEMENTATION, blockNumber }),
    client.readContract({ address: POLYGON_USDCE, abi: erc20Abi, functionName: 'balanceOf', args: [vault], blockNumber }),
    client.readContract({ address: POLYGON_USDCE, abi: erc20Abi, functionName: 'allowance', args: [vault, POLYGON_COLLATERAL], blockNumber }),
    client.readContract({ address: POLYGON_USDCE, abi: erc20Abi, functionName: 'decimals', blockNumber }),
    client.getBlock({ blockNumber }),
  ]);
  if (!implementationCode || implementationCode === '0x' || decimals !== 6 || balance < BigInt(amountUnits)
    || allowance < BigInt(amountUnits) || !canonical.hash || !same(canonical.hash, block.hash)) {
    throw new ApiError(503, 'UNWRAP_LIQUIDITY_UNAVAILABLE', 'Exact withdrawal delivery could not be verified.');
  }
  const terms = collateralUnwrapTermsSchema.parse({ kind: 'unwrap_collateral_to_usdce', asset: POLYGON_COLLATERAL,
    outputAsset: POLYGON_USDCE, offramp: COLLATERAL_OFFRAMP, vault, recipient: destination, amountUnits,
    deployment: { offrampCodeHash: keccak256(offrampCode), collateralImplementation: COLLATERAL_IMPLEMENTATION,
      collateralImplementationCodeHash: keccak256(implementationCode), outputCodeHash: keccak256(outputCode) } });
  if (expected && JSON.stringify(terms) !== JSON.stringify(collateralUnwrapTermsSchema.parse(expected))) {
    throw new ApiError(409, 'UNWRAP_TERMS_CHANGED', 'The withdrawal route changed. Review the original operation before continuing.');
  }
  return terms;
}
