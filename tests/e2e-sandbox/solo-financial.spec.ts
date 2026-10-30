import {test,expect} from '@playwright/test';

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
