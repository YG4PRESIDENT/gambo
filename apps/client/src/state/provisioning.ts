import { useSyncExternalStore } from 'react';
import { z } from '@gambo/core/validation';
import { readProvisioningBytes, writeProvisioningBytes, observeProvisioningChanges } from '../storage/provisioning';
const schema=z.object({ownerId:z.uuid(),ownerDid:z.string().startsWith('did:privy:'),walletId:z.uuid(),operationId:z.uuid(),phase:z.enum(['DEPLOY','APPROVALS','CREDENTIALS']),stage:z.enum(['reviewed','signing','submitting'])}).strict();
export type ProvisionReference=z.infer<typeof schema>;
let snapshot:{ready:boolean;marker:ProvisionReference|null;error:string}={ready:false,marker:null,error:''},loading:Promise<void>|null=null,observing=false,writes=Promise.resolve();
const listeners=new Set<()=>void>();
const emit=(patch:Partial<typeof snapshot>)=>{snapshot={...snapshot,...patch};for(const fn of listeners)fn();};
export const getProvisionReference=()=>snapshot;
export function hydrateProvisionReference(){if(!observing){observing=true;observeProvisioningChanges(()=>{loading=null;void hydrateProvisionReference();});}return loading??=(async()=>{try{const bytes=await readProvisioningBytes();emit({ready:true,marker:bytes===null?null:schema.parse(JSON.parse(bytes)),error:''});}catch{emit({ready:false,error:'Original setup reference cannot be restored. Do not create another setup/signature.'});loading=null;}})();}
const same=(a:ProvisionReference,b:ProvisionReference)=>['ownerId','ownerDid','walletId','operationId','phase'].every((key)=>a[key as keyof ProvisionReference]===b[key as keyof ProvisionReference]);
export function rememberProvisionReference(raw:ProvisionReference){const next=writes.then(async()=>{await hydrateProvisionReference();if(!snapshot.ready)throw new Error(snapshot.error);const marker=schema.parse(raw),prior=snapshot.marker,rank={reviewed:0,signing:1,submitting:2};if(prior&&(!same(prior,marker)||rank[marker.stage]!==rank[prior.stage]+1))throw new Error('The original setup cannot be replaced or signed again.');await writeProvisioningBytes(JSON.stringify(marker));emit({marker,error:''});});writes=next.catch(()=>undefined);return next;}
/** Caller must first read matching original VERIFIED or unused REVOKED state. */
export function dismissProvisionReference(expected:ProvisionReference){const next=writes.then(async()=>{if(!snapshot.ready||!snapshot.marker||!same(snapshot.marker,expected))throw new Error('Original setup changed.');await writeProvisioningBytes(null);emit({marker:null,error:''});});writes=next.catch(()=>undefined);return next;}
export function useProvisionReference(){return useSyncExternalStore((fn)=>{listeners.add(fn);return()=>{listeners.delete(fn);};},getProvisionReference,getProvisionReference);}
