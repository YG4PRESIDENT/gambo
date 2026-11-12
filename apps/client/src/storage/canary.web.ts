const key='gambo.live-canary.reference.v1';
export async function readCanaryBytes(){return globalThis.localStorage.getItem(key);}
export async function writeCanaryBytes(value:string|null,expected:string|null){if(value&&value.length>1500)throw new Error('Canary identity reference exceeds bounds.');
 if(!globalThis.navigator?.locks)throw new Error('Cross-tab canary exclusion is unavailable. Use the original CLI, not another signing prompt.');
 await globalThis.navigator.locks.request(key,async()=>{if(globalThis.localStorage.getItem(key)!==expected)throw new Error('Another tab changed the original canary. Read its status; never sign again.');if(value===null)globalThis.localStorage.removeItem(key);else globalThis.localStorage.setItem(key,value);});
}
