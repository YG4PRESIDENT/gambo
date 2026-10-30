import 'server-only';
import { createPublicClient, erc20Abi, http, keccak256, parseAbi } from 'viem';
import { polygon } from 'viem/chains';
import { production } from '@polymarket/client';
import { z } from '@gambo/core/validation';
import { collateralWrapTermsSchema, collateralWrapSource, POLYGON_NATIVE_USDC, COLLATERAL_ONRAMP, type CollateralWrapTerms } from '@gambo/core/wallet-actions';
import { POLYGON_COLLATERAL } from '@gambo/core/collateral-offramp';
import { moneyAddressSchema } from '@gambo/core/funding';
import { positiveUnitsSchema } from '@gambo/core/money';
import { ApiError } from '../api-v1';
const IMPLEMENTATION = '0xCe84E053301A82937F90ee2C2c1889cAb1db25dE';
const SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const abi = parseAbi(['function COLLATERAL_TOKEN() view returns (address)', 'function USDCE() view returns (address)', 'function USDC() view returns (address)',
  'function VAULT() view returns (address)', 'function rolesOf(address) view returns (uint256)', 'function paused(address) view returns (bool)']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Read-only source-specific contract checks. Observed code hashes are review
 * facts, not deployment acceptance: the policy must independently bind them. */
export async function readVerifiedCollateralWrap(source: string, wallet: string, units: string, expected?: CollateralWrapTerms,
  now = Date.now(), transport?: { fetch: typeof fetch }): Promise<CollateralWrapTerms> {
  let sourceAsset: ReturnType<typeof collateralWrapSource>;
  try { sourceAsset = collateralWrapSource(source); }
  catch { throw new ApiError(503, 'CONVERSION_SOURCE_UNSUPPORTED', 'Only exact native Polygon USDC or USDC.e sources are supported; each requires independent deployment and route acceptance.'); }
  const recipient = moneyAddressSchema.parse(wallet) as `0x${string}`, amountUnits = positiveUnitsSchema.parse(units);
  if (BigInt(amountUnits) >= 1n << 256n) throw new Error('uint256 overflow');
  const chain = z.object({ chainId: z.literal(137), rpc: z.url() }).parse(production);
  if (new URL(chain.rpc).protocol !== 'https:') throw new Error('Pinned Polygon RPC required.');
  const client = createPublicClient({ chain: polygon, transport: http(chain.rpc, { retryCount: 0, timeout: 8000, fetchFn: transport?.fetch }) });
  if (await client.getChainId() !== 137) throw new Error('Conversion chain mismatch.');
  const block = await client.getBlock({ blockTag: 'latest' });
  const age = now - Number(block.timestamp) * 1000;
  if (!block.hash || age < -5000 || age > 30000) throw new Error('Current canonical conversion evidence unavailable.');
  const blockNumber = block.number;
  const [collateral, asset, vault, roles, paused, implementation, onrampCode, sourceCode, collateralCode, implementationCode, balance, allowance, sourceDecimals, outputDecimals] = await Promise.all([
    client.readContract({ address: COLLATERAL_ONRAMP, abi, functionName: 'COLLATERAL_TOKEN', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: same(sourceAsset, POLYGON_NATIVE_USDC) ? 'USDC' : 'USDCE', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: 'VAULT', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi, functionName: 'rolesOf', args: [COLLATERAL_ONRAMP], blockNumber }),
    client.readContract({ address: COLLATERAL_ONRAMP, abi, functionName: 'paused', args: [sourceAsset], blockNumber }),
    client.getStorageAt({ address: POLYGON_COLLATERAL, slot: SLOT, blockNumber }),
    client.getCode({ address: COLLATERAL_ONRAMP, blockNumber }), client.getCode({ address: sourceAsset, blockNumber }),
    client.getCode({ address: POLYGON_COLLATERAL, blockNumber }), client.getCode({ address: IMPLEMENTATION, blockNumber }),
    client.readContract({ address: sourceAsset, abi: erc20Abi, functionName: 'balanceOf', args: [recipient], blockNumber }),
    client.readContract({ address: sourceAsset, abi: erc20Abi, functionName: 'allowance', args: [recipient, COLLATERAL_ONRAMP], blockNumber }),
    client.readContract({ address: sourceAsset, abi: erc20Abi, functionName: 'decimals', blockNumber }),
    client.readContract({ address: POLYGON_COLLATERAL, abi: erc20Abi, functionName: 'decimals', blockNumber }),
  ]);
  if (!same(collateral, POLYGON_COLLATERAL) || !same(asset, sourceAsset) || /^0x0{40}$/i.test(vault)
    || paused || (roles & 2n) !== 2n || !implementation || !same(`0x${implementation.slice(-40)}`, IMPLEMENTATION)
    || [onrampCode, sourceCode, collateralCode, implementationCode].some((v) => !v || v === '0x')
    || sourceDecimals !== 6 || outputDecimals !== 6 || balance < BigInt(amountUnits) || allowance !== 0n
    || (await client.getBlock({ blockNumber })).hash !== block.hash) throw new Error('Exact conversion configuration, liquidity or zero initial allowance unavailable.');
  const terms = collateralWrapTermsSchema.parse({ kind: 'wrap_collateral_to_pusd', asset: sourceAsset, outputAsset: POLYGON_COLLATERAL,
    onramp: COLLATERAL_ONRAMP, recipient, vault, amountUnits, deployment: { onrampCodeHash: keccak256(onrampCode!), sourceCodeHash: keccak256(sourceCode!),
      collateralCodeHash: keccak256(collateralCode!), collateralImplementation: IMPLEMENTATION, collateralImplementationCodeHash: keccak256(implementationCode!) } });
  if (expected && JSON.stringify(terms) !== JSON.stringify(collateralWrapTermsSchema.parse(expected))) throw new Error('Conversion deployment or original terms changed; review required.');
  return terms;
}
