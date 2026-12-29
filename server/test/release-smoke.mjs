// Local Docker upgrade check. Do not accept URLs or credentials for a real store.
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { once } from 'node:events';
import { resolve } from 'node:path';

const prior = process.argv[2] === 'previous';
const api = 'http://127.0.0.1:18119/api';
const root = 'http://127.0.0.1:18118/medstock/';
const app = express();
app.use('/medstock', express.static('dist'));
app.get('/medstock/*path', (_req,res) => res.sendFile(resolve('dist/index.html')));
const web = app.listen(18118,'127.0.0.1');
await once(web,'listening');
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.BROWSER_BIN});
  const page = await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button',{name,exact:true});
  const fill = (name,value) => page.getByLabel(name,{exact:typeof name==='string'}).first().fill(value);
  await page.goto(root);
  await fill('Phone',process.env.OWNER_PHONE);
  await fill('Password',process.env.OWNER_PASSWORD);
  const [login] = await Promise.all([
    page.waitForResponse(r=>r.url()===api+'/auth/login' && r.request().method()==='POST'),
    button('Sign in').click()
  ]);
  assert.equal(login.status(),200);
  const {token}=await login.json();
  const call = async (path,body)=> {
    const res=await fetch(api+path,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      method:body?'POST':'GET',body:JSON.stringify(body)});
    assert.equal(res.status,200,path);
    return res.json();
  };
  await page.getByRole('link',{name:'Reports & Analytics',exact:true}).waitFor();
  if (prior) {
    const m = await call('/medicines',{brandName:'Synthetic',manufacturer:'Fixture',form:'Tablet',
      baseUnitLabel:'tab',packUnitLabel:'strip',unitsPerPack:10,stripsPerBox:2,gstPercent:5,hsnCode:'123',scheduleType:'OTC'});
    const supplier = await call('/suppliers',{name:'QA Supplier'});
    await call('/purchases',{supplierId:supplier.id,invoiceNumber:'QA-01',invoiceDate:'2026-01-01',terms:'credit',
      lines:[{medicineId:m.id,paidPacks:3,freePacks:0,sectionCode:'A-01-01',batchNumber:'QA1',
        expiryDate:'2099-12-31',mrpPaisePerPack:1200,saleRatePaisePerPack:1050,purchaseRatePaisePerPack:800,gstPercent:5}]});
    for(let i=0;i<2;i++) await call('/sales',{items:[{medicineId:m.id,unitType:'strip',quantity:1}],paymentMethod:'cash'});
  }
  const workspace=await call('/workspace');
  assert.equal(workspace.invoiceReturns,prior?undefined:2);
  assert.equal(workspace.sales.length,2);
  assert.equal(workspace.sales.filter(s=>s.isReturned).length,prior?0:1);
  const sale=workspace.sales.find(s=>!s.isReturned);
  await page.goto(root+'sales/returns?invoice='+sale.id);
  if(prior){
    await page.getByText(/This server supports whole invoices only/).waitFor();
    assert.equal(await button('Clear quantities').count(),0);
  } else {
    await fill(/Line 1 · base units/,'4');
    await page.getByText(/Partial return · GST/).first().waitFor();
  }
  await fill('Return reason','Upgrade rehearsal');
  await button('Review return').click();
  const [refund] = await Promise.all([
    page.waitForResponse(r=>r.url()===api+'/sales/'+sale.id+'/return' && r.request().method()==='POST'),
    button('Confirm return').click()
  ]);
  assert.equal(refund.status(),200);
  const saved=await call('/sales/'+sale.id);
  assert.equal(saved.isReturned,prior);
  if(!prior) assert.equal(saved.returns[0].amountPaise,420);
  await page.goto(root+'reports');
  await page.getByText(prior?'Active invoices':'Invoices issued',{exact:true}).waitFor();
  await page.goto(root+'super-admin');
  await fill('Admin email',process.env.SUPER_ADMIN_EMAIL);
  await fill('Admin password',process.env.SUPER_ADMIN_PASSWORD);
  await button('Sign in to Super Admin').click();
  await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
  await button('Medical stores').click();
  await fill('Search stores','  main  ');
  await page.getByText('main',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS container',process.argv[2],'owner, persisted refund, reports, Super Admin and padded store search');
} finally {
  await browser?.close();
  web.close();
}
