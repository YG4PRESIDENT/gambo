import {test,expect} from '@playwright/test';

test('separate live canary is clearly not Sandbox money; default read gate cannot sign, create an owner or chain financial stages',async({page})=>{
 const errors:string[]=[],financial:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/api\/(?:v1\/(?:quotes|exits|wallet|funding|withdrawals|baskets)(?:\/|\?|$)|execute-supertake)/.test(r.url()))financial.push(r.url());});
 // Recorded disabled response: a Sandbox regression must NEVER consume an
 // operator's newly populated LIVE credentials, even for read-only probes.
 await page.route('**/api/local/live-canary',route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'CANARY_DEBUG_DISABLED',message:'Recorded disabled read gate.'}})}));
 await page.goto('/debug');await expect(page.getByText('Separate LIVE canary — not practice money',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Authorize this ONE reviewed original action',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Stage 1: Read-only live credential handshake (no model completion)',exact:true}).click();
 await expect(page.getByText(/Live handshake is disabled, unconfigured or unavailable/)).toBeVisible();
 await expect(page.getByText(/The separate LIVE canary panel below is not a practice-money test/)).toBeVisible();
 expect(financial).toEqual([]);expect(errors).toEqual([]);
});

test('Solo financial inspector proves exact source-bound isolated protocols without a customer signer or real financial POST',async({page})=>{
 test.setTimeout(210000);
 const errors:string[]=[],realFinancialPosts:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',request=>{if(request.method()==='POST'&&/\/api\/v1\/(quotes|exits|wallet|funding|withdrawals|baskets)(?:\/|$)/.test(request.url()))realFinancialPosts.push(new URL(request.url()).pathname);});
 await page.goto('/debug');
 await expect(page.getByText('Live Verification & Smoke-Test Dashboard',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Inspect Solo Financial Protocol Proof',exact:true}).click();
 const evidence=page.getByLabel('Solo financial protocol proof',{exact:true});
 await expect(evidence).toContainText('Isolated protocol proof: passed',{timeout:190000});
 await expect(evidence).toContainText('"actualCustomerMoneyMoved": false');
 await expect(evidence).toContainText('"providerAcceptance": false');
 await expect(evidence).toContainText('"failed": 0');
 await expect(evidence).toContainText('"skipped": 0');
 await expect(evidence).toContainText('"sourceDigest":');
 await expect(evidence).toContainText('"nativeUsdcDirectWrapImplemented": true');
 await expect(page.getByRole('alert')).toHaveCount(0);
 expect(realFinancialPosts).toEqual([]);expect(errors).toEqual([]);
});
