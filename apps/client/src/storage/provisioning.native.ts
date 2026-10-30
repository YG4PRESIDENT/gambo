import * as SecureStore from 'expo-secure-store';
const key='gambo.wallet-setup-reference.v1';
export async function readProvisioningBytes(){return SecureStore.getItemAsync(key);}
export async function writeProvisioningBytes(value:string|null){if(value===null)await SecureStore.deleteItemAsync(key);else{if(encodeURIComponent(value).length>1500)throw new Error('Setup reference exceeds safe bounds.');await SecureStore.setItemAsync(key,value,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});}}
export function observeProvisioningChanges(_fn:()=>void){return ()=>undefined;}
