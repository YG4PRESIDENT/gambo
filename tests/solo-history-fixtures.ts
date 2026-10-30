import {encodeAbiParameters,encodeEventTopics as rawEventTopics,erc1155Abi,erc20Abi} from 'viem';
import {historyFillAbi,type HistoryLog} from '../src/lib/server/accounting/history-receipts';
import {walletSetupRequirements} from '../src/lib/server/accounts/wallet';
export function encodeEventTopics(args:Parameters<typeof rawEventTopics>[0]){return rawEventTopics(args).map(topic=>{if(typeof topic!=='string')throw new Error('Exact canonical topic required');return topic;});}
export const historyWallet='0x1111111111111111111111111111111111111111';
export const historyHash=`0x${'a'.repeat(64)}`;
export function canonicalFixture(side:0|1=0){
 const c=walletSetupRequirements().contracts,exchange=c.exchangeV3 as `0x${string}`,wallet=historyWallet as `0x${string}`,token=(3n<<248n)+1n,zero=`0x${'0'.repeat(64)}` as `0x${string}`;
 const fill:HistoryLog={address:exchange,logIndex:3,topics:encodeEventTopics({abi:historyFillAbi,eventName:'OrderFilled',args:{orderHash:historyHash as `0x${string}`,maker:wallet,taker:exchange}}),data:encodeAbiParameters([{type:'uint8'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'uint256'},{type:'bytes32'},{type:'bytes32'}],[side,token,side===0?7n:3n,side===0?3n:7n,1n,zero,zero])};
 const transfer:HistoryLog={address:c.collateralToken,logIndex:1,topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from:side===0?wallet:exchange,to:side===0?exchange:wallet}}),data:encodeAbiParameters([{type:'uint256'}],[side===0?8n:6n])};
 const position:HistoryLog={address:c.positionManager,logIndex:2,topics:encodeEventTopics({abi:erc1155Abi,eventName:'TransferSingle',args:{operator:exchange,from:side===0?exchange:wallet,to:side===0?wallet:exchange}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[token,3n])};
 return {wallet,transactionHash:historyHash,blockNumber:'100',blockHash:`0x${'b'.repeat(64)}`,transactionIndex:2,logs:[transfer,position,fill]};
}
