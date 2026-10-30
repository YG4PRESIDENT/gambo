import { encodeAbiParameters, keccak256 } from 'viem';
import { positiveUnitsSchema } from '@gambo/core/money';

/** Pinned @polymarket/client 0.14.0 src/protocol.ts (MIT) wire derivation.
 * Those helpers are not public SDK exports. Reproduce the documented bytes31
 * layout using Viem and reject unsupported/opposing positions BEFORE the RFQ.
 * This is market identity math, never order generation, signing or authority.
 */
export function canonicalComboPositions(ids:readonly string[]){
  if(ids.length<2||ids.length>10)throw new Error('Combo requires 2–10 exact underlying positions');
  const legs=ids.map((raw)=>{
    const value=BigInt(positiveUnitsSchema.parse(raw)),hex=value.toString(16).padStart(64,'0');
    const module=Number.parseInt(hex.slice(0,2),16),outcome=Number.parseInt(hex.slice(-2),16);
    if(![1,2].includes(module)||outcome>1)throw new Error('Combo legs must be original binary/neg-risk YES or NO positions');
    return {value,condition:hex.slice(0,-2)};
  }).sort((a,b)=>a.value<b.value?-1:a.value>b.value?1:0);
  for(let index=1;index<legs.length;index++)if(legs[index]!.condition===legs[index-1]!.condition)throw new Error('Duplicate/opposing Combo condition');
  const encoded=encodeAbiParameters([{type:'uint256[]'}],[legs.map((leg)=>leg.value)]);
  const hash=keccak256(encodeAbiParameters([{type:'uint256'},{type:'bytes'}],[3n,encoded]));
  const conditionId=`0x03${hash.slice(34)}0000000000000000000000000000`;
  return {legPositionIds:legs.map((leg)=>leg.value.toString()),conditionId,
    positionIds:[BigInt(`${conditionId}00`).toString(),BigInt(`${conditionId}01`).toString()] as const};
}
