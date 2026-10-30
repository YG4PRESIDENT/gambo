import { writeFile } from 'node:fs/promises';
const env=process.env,raw=env.GAMBO_VERIFIED_LINK_ORIGIN,team=env.APPLE_TEAM_ID,bundle=env.APPLE_BUNDLE_ID??'app.gambo.mobile',pkg=env.ANDROID_PACKAGE??'app.gambo.mobile';
const fingerprints=(env.ANDROID_SHA256_FINGERPRINTS??'').split(',').map(v=>v.trim().toUpperCase()).filter(Boolean);
async function main(){
 const origin=new URL(raw??'');if(origin.protocol!=='https:'||origin.origin!==raw||origin.username||origin.password||!/^[A-Z0-9]{10}$/.test(team??'')||!fingerprints.length||fingerprints.some(v=>!/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(v)))throw new Error('Verified origin and actual signing identifiers are required.');
 const read=async(path)=>{const r=await fetch(`${origin.origin}/.well-known/${path}`,{redirect:'error',signal:AbortSignal.timeout(6500),cache:'no-store'});if(!r.ok)throw new Error('Association unavailable');const reader=r.body?.getReader();if(!reader)throw new Error('Empty association');const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>131072){await reader.cancel();throw new Error('Association exceeds bound');}chunks.push(value);}}finally{reader.releaseLock();}return JSON.parse(Buffer.concat(chunks).toString('utf8'));};
 const [apple,android]=await Promise.all([read('apple-app-site-association'),read('assetlinks.json')]),appID=`${team}.${bundle}`;
 const details=apple.applinks?.details??[],appleValid=details.some(v=>v.appID===appID||v.appIDs?.includes(appID))&&apple.webcredentials?.apps?.includes(appID)===true;
 const androidValid=Array.isArray(android)&&android.some(v=>v.relation?.includes('delegate_permission/common.handle_all_urls')&&v.target?.namespace==='android_app'&&v.target.package_name===pkg&&fingerprints.every(f=>v.target.sha256_cert_fingerprints?.map(s=>s.toUpperCase()).includes(f)));
 if(!appleValid||!androidValid)throw new Error('Exact application/signing associations are unverified.');
 await writeFile('apps/client/.link-evidence.json',JSON.stringify({origin:origin.origin,iosBundleId:bundle,androidPackage:pkg,appleValid,androidValid,checkedAt:new Date().toISOString()}),{mode:0o600});
 console.log('Actual HTTPS associations verified. Rebuild native clients; device opening/passkeys are a separate acceptance check.');
}
void main().catch(()=>{console.error('Link verification failed. No domain/association was invented or deployed.');process.exitCode=1;});
