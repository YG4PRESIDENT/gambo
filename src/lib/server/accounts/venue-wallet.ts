import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../api-v1';
import type { WalletAccount } from '../trading/bridge';
import { decryptL2Credentials } from './credentials';

export async function loadReadyVenueWallet(db:SupabaseClient,ownerId:string,id?:string):Promise<WalletAccount>{
  let query=db.from('gambo_wallets').select('id,owner_id,owner_eoa,deposit_address,venue_credentials_ciphertext')
    .eq('owner_id',ownerId).eq('chain_id',137).eq('signature_type',3).eq('provisioning_status','ready');
  if(id)query=query.eq('id',id);
  const {data,error}=await query.limit(2);
  if(error)throw new ApiError(503,'WALLET_STORAGE_UNAVAILABLE','Personal wallet storage is unavailable.');
  if(data?.length!==1||!data[0]!.venue_credentials_ciphertext)throw new ApiError(409,'WALLET_SETUP_REQUIRED','One ready personal Deposit Wallet with verified credentials is required.');
  const row=data[0]!;
  const link=await db.from('gambo_wallet_owner_links').select('owner_eoa').eq('owner_id',ownerId).eq('owner_eoa',row.owner_eoa).maybeSingle();
  if(link.error||!link.data)throw new ApiError(409,'WALLET_OWNERSHIP_REQUIRED','Verify the existing personal signer first.');
  return {id:row.id,ownerId,ownerEoa:row.owner_eoa,depositWallet:row.deposit_address,
    credentials:decryptL2Credentials(row.venue_credentials_ciphertext,{ownerId,walletId:row.id})};
}
