// Browser checks for the read-only evidence and the clean, isolated launch page.
// Never send a session write. Follow only loopback origins chosen on the CLI.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const [reader,web,app]=process.argv.slice(2);
assert.ok([reader,web,app].every(p=>/^[1-9]\d{3,4}$/.test(p)&&Number(p)<=65535));
const [review,home,player]=[reader,web,app].map(p=>'http://127.0.0.1:'+p);
const dir=await mkdtemp(join(MANAGED_OUTPUT,'participant-reader-'));
console.log('Evidence',dir);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const results=[];
try{
  for(const width of [1365,390]){
    const c=await browser.newContext({viewport:{width,height:width===390?844:880}});
    const errors=[],blocked=[];
    try{
      c.setDefaultTimeout(8000);
      await c.route('**/*',route=>{
        const r=route.request();
        if(![home,review,player].includes(new URL(r.url()).origin)||!['GET','HEAD'].includes(r.method())){
          blocked.push(r.method());return route.abort();
        }
        return route.continue();
      });
      const page=await c.newPage();
      page.on('pageerror',err=>errors.push(err.message));
      const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow');
      const shot=k=>page.screenshot({path:join(dir,width+'-'+k+'.png')});
      assert.equal((await page.goto(review+'/')).status(),200);
      await page.locator('#step').waitFor();
      assert.equal(await page.locator('header a').getAttribute('href'),home+'/rpg');
      assert.deepEqual(await page.locator('.clock').allInnerTexts(),['09:05','09:10']);
      await fit();await shot('begin');
      await page.locator('summary').first().click();
      assert.match(await page.locator('details').first().innerText(),/引用第 2 次决定/);
      for(const id of await page.locator('#visit option').evaluateAll(opts=>opts.map(o=>o.value))){
        await page.locator('#visit').selectOption(id);
        const n=await page.locator('#step option').count();
        assert.ok(n>1);
        await page.locator('#prev').click();
        await fit();
        await page.locator('#next').click();
        await page.locator('#step').selectOption(String(n-1));
        await fit();
        if(id.startsWith('one')||id.startsWith('two'))assert.match(await page.locator('.record').innerText(),/本次条件已经失效/);
      }
      const nav=page.locator('nav button');
      await nav.nth(1).click();
      await page.locator('#picks button').last().click();
      assert.match(await page.locator('#result').innerText(),/3470[\s\S]*3495/);await fit();
      await shot('pair');
      await nav.nth(2).click();
      assert.match(await page.locator('main').innerText(),/下场登记凭条/);await fit();
      await nav.nth(3).click();
      const meter=page.locator('#meter'),options=await meter.locator('option').allTextContents();
      assert.equal(options.length,16);
      for(const [index] of options.entries()){
        await meter.selectOption({index});
        assert.ok(await page.locator('tbody tr').count()>0);
        const messages=await page.locator('tbody td:nth-child(3)').allTextContents();
        assert.ok(messages.length>0&&messages.every(m=>/^[1-9]\d* \/ [1-9]\d*$/.test(m)));
        await fit();
      }
      await meter.selectOption('unknown');
      assert.match(await page.locator('tbody').innerText(),/—/);
      await meter.selectOption('one-task');
      assert.equal(await page.locator('tbody tr').count(),11);
      await shot('meter');
      const restricted=await c.request.get(review+'/index.json',{maxRedirects:0});
      assert.equal(restricted.status(),404);
      assert.equal((await page.goto(home+'/rpg')).status(),200);
      await page.getByRole('searchbox').fill('卡牌商店模拟器');
      const href=await page.getByRole('link',{name:'进入卡牌商店模拟器 · 完整版',exact:true}).getAttribute('href');
      assert.equal(new URL(href).origin,player);
      assert.equal((await c.request.get(href,{maxRedirects:0})).status(),200);
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
      results.push({width,href,samples:options.length,errors,blocked});
      console.log(width,'OK',href);
    }finally{await c.close();}
  }
  await writeFile(join(dir,'checked.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}
