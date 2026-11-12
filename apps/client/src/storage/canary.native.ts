import * as SecureStore from 'expo-secure-store';
const key='gambo.live-canary.reference.v1';let tail:Promise<void>=Promise.resolve();
export async function readCanaryBytes(){await tail;return SecureStore.getItemAsync(key);}
export async function writeCanaryBytes(value:string|null,expected:string|null){if(value&&encodeURIComponent(value).length>1500)throw new Error('Canary identity reference exceeds bounds.');
 const work=tail.then(async()=>{if(await SecureStore.getItemAsync(key)!==expected)throw new Error('The original canary changed. Read its status; never sign again.');if(value===null)await SecureStore.deleteItemAsync(key);else await SecureStore.setItemAsync(key,value,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});});tail=work.catch(()=>undefined);return work;
}
