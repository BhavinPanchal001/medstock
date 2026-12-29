// Check public routes only. Never sign in to a customer store from CI.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = 'https://bhavinpanchal001.github.io/medstock/';
const api = 'https://p01--medstock-api--m5gv6ktzs6vj.code.run/health';
const sha = process.env.GITHUB_SHA;
assert.match(sha, /^[a-f0-9]{40}$/);
const browser = await chromium.launch({executablePath:process.env.BROWSER_BIN});
try {
  console.log('Chrome', browser.version());
  const page = await browser.newPage({ serviceWorkers:'block' });
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  const resp = await page.goto(api);
  assert.equal(resp.status(),200);
  const status = await resp.json();
  assert.equal(status.ok,true);
  console.log('PASS live API health, returns version',status.invoiceReturns ?? 1);
  const deadline=Date.now()+180000;
  for (;;) {
    await page.goto(base+'?release='+sha,{waitUntil:'domcontentloaded'});
    if (await page.locator('meta[name="medstock-revision"][content="'+sha+'"]').count()) break;
    if (Date.now()>deadline) throw Error('The new Pages revision is not visible yet');
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  console.log('PASS live Pages revision',sha);
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    for (const route of ['','sales/returns','purchases/returns','reports','super-admin']) {
      await page.goto(base+route+'?release='+sha);
      const admin = route==='super-admin';
      await page.getByRole('button',{name:admin?'Sign in to Super Admin':'Sign in',exact:true}).waitFor({timeout:20000});
      assert.equal(await page.locator('meta[name="medstock-revision"]').getAttribute('content'),sha);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      console.log('PASS live',width,route||'home',admin?'admin sign-in':'staff sign-in');
    }
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
