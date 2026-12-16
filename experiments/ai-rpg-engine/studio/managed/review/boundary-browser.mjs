// Read-only acceptance of the local evidence viewer using the same browser
// installation as ../browser-check.mjs. No live services or external assets.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const port=process.argv[2]??'19447';
assert.ok(/^[1-9]\d{3,4}$/.test(port)&&Number(port)<=65535);
const origin='http://127.0.0.1:'+port;
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'viewer-'));
console.log(dir);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const result=[];
try{
  for(const width of [1365,390]){
    const c=await browser.newContext({viewport:{width,height:width===390?844:890}});
    const errors=[],urls=[];
    c.setDefaultTimeout(9000);
    await c.route('**/*',r=>{
      const req=r.request(),u=new URL(req.url());
      urls.push(u.pathname);
      if(req.method()==='GET'&&u.origin===origin)return r.continue();
      errors.push(req.method()+' '+u.origin);
      return r.abort();
    });
    const p=await c.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.on('response',r=>{if(r.status()!==200)errors.push(r.url());});
    const main=p.locator('main');
    async function capture(tag){
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await p.screenshot({path:join(dir,width+'-'+tag+'.png')});
    }
    await p.goto(origin+'/');
    await main.getByText('钟楼下的原话与旁白').waitFor();
    await capture('opening');
    assert.equal(await main.locator('mark').count(),2);
    const timeline=main.locator('section').filter({hasText:'第 2 轮的原话和旁白去了哪里'});
    assert.match(await timeline.innerText(),/只剩下旁白[\s\S]*人物原话与旁白都在/);
    await timeline.evaluate(e=>e.scrollIntoView({block:'start'}));
    await capture('turns');
    for(const n of [3,5,4]){
      await timeline.getByRole('button',{name:'第 '+n+' 轮'}).click();
      const text=await timeline.locator('.active h3').innerText();
      assert.equal(text,n===5?'两者都已退出原文窗口':'人物原话与旁白都在');
    }
    await timeline.locator('.active summary').click();
    const pre=timeline.locator('.active pre');
    await pre.getByText(/仅记录言论/).waitFor();
    assert.ok((await pre.innerText()).includes('耐久度也回到了满格'));
    await capture('request');
    await p.locator('nav a[href="#shop"]').click();
    await main.getByText('误提案留下 0 张新回执').waitFor();
    assert.match(await main.innerText(),/3470[\s\S]*3495[\s\S]*3470/);
    await capture('shop');
    await main.getByRole('button',{name:'第 3 轮后'}).click();
    assert.equal(await main.locator('.active .reading strong').allTextContents().then(a=>a.join('')),'无无无无无');
    await main.getByText('查看唯一的成交回执').click();
    await main.locator('details[open] pre').getByText(/3495/).waitFor();
    await capture('sale');
    await p.locator('nav a[href="#counts"]').click();
    await main.getByText(/每版 35 次模拟请求/).waitFor();
    assert.equal(await main.locator('.breakdown').count(),35);
    await capture('totals');
    await main.locator('.breakdown summary').first().click();
    await capture('measure');
    await p.reload();
    await main.locator('.breakdown').first().waitFor();
    assert.deepEqual(errors,[]);
    result.push({width,urls,errors,dispatches:0});
    await c.close();
  }
  for(const [method,path] of [['POST','/'],['GET','/log'],['GET','/comparison.json']]){
    const res=await fetch(origin+path,{method,redirect:'manual'});
    assert.equal(res.status,404);
  }
  await writeFile(join(dir,'check.json'),JSON.stringify(result),{flag:'wx'});
  console.log('Read-only evidence at both widths passed.');
}finally{await browser.close();}
