// Verify the immutable report, local links and responsive controls without starting a story.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'consent-report-'));
const [directory,site='19491',play='19492',port='19497',mode='live']=process.argv.slice(2);
assert.ok(isAbsolute(directory)&&[site,play,port].every(n=>/^[1-9]\d{3,4}$/.test(n)&&Number(n)<=65535));
const home='http://127.0.0.1:'+site,player='http://127.0.0.1:'+play,review='http://127.0.0.1:'+port;
const data=JSON.parse(await readFile(join(directory,'review.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const records=[];
console.log(dir);
try{
  for(const width of [1365,390]){
    const c=await browser.newContext({viewport:{width,height:width===390?844:900}});
    c.setDefaultTimeout(18000);
    await c.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(mode==='draft'&&u.origin===review)return r.fulfill({path:join(directory,'review.html'),contentType:'text/html'});
      return [home,player,review].includes(u.origin)?r.continue():r.abort();
    });
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error'&&m.text().includes('Security Policy'))errors.push(m.text());});
    const res=await p.goto(review);
    assert.equal(res.status(),200);
    if(mode==='live'){
      assert.match(res.headers()['content-security-policy'],/default-src 'none'/);
      assert.equal((await c.request.get(review+'/review.json',{maxRedirects:0})).status(),404);
      assert.equal((await c.request.post(review,{maxRedirects:0})).status(),404);
    }
    const snap=key=>p.screenshot({path:join(dir,width+'-'+key+'.png')});
    const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&
      [...document.querySelectorAll('table,section,header,.cases,.grid')].every(el=>el.scrollWidth<=el.clientWidth+1)));
    await fit();await snap('opening');
    const cases=p.locator('[data-pick]');
    assert.equal(await cases.count(),data.paths.length);
    for(const [i,r] of data.paths.entries()){
      await cases.nth(i).click();
      const box=p.locator('[data-path]:visible');
      assert.equal(await box.getAttribute('data-path'),String(i));
      const label=await box.locator('.casehead h2').textContent();
      assert.equal(label,r.label);
      for(const [j,s] of r.timeline.entries()){
        await box.locator('[data-step]').nth(j).click();
        const step=box.locator('[data-frame]:visible');
        assert.equal(await step.locator('.receipt').count(),s.events.length);
        assert.ok((await step.innerText()).includes(s.label));
        if(s.person?.history.length)assert.ok((await step.innerText()).includes(s.person.history[0].text));
        await fit();
      }
      await box.locator('.chapters>details>summary').nth(0).click();
      const texts=box.locator('.transcript');
      assert.equal(await texts.count(),4);
      await texts.last().locator('summary').click();
      assert.equal(await texts.last().locator('pre').first().textContent(),r.turns.at(-1).raw);
      await fit();
      await box.locator('.chapters>details>summary').nth(2).click();
      const stats=box.locator('.report details');
      assert.equal(await stats.count(),r.calls.length);
      await stats.first().locator('summary').click();
      await fit();
      await p.evaluate(()=>window.scrollTo(0,0));
    }
    await snap('other');
    const url=await p.locator('nav a').last().getAttribute('href');
    assert.ok(url.startsWith(player+'/play?'));
    if(width===1365&&mode==='live'){
      const params=new URL(url).searchParams;
      assert.equal(params.get('library'),home+'/rpg');
      const item=await (await c.request.get(home+'/rpg-hall.json',{maxRedirects:0})).json();
      assert.ok(item.entries.some(x=>x.id===params.get('work')&&x.versionId===params.get('version')));
      const root=home+'/rpg-app/hall/'+params.get('work')+'/'+params.get('version')+'/chat/api/';
      const status=await (await c.request.get(root+'status',{maxRedirects:0})).json();
      assert.ok(status.offlineSimulation===true&&status.providerEnabled===false&&status.managedAgreement===true);
      const gate=await c.newPage();await gate.goto(url);
      const a=gate.frameLocator('iframe').first();
      // The original opening renders its initial CTA before the card applies a guide selection.
      await a.locator('#guide1').click();
      await a.locator('#begin').filter({hasText:/户外街访/}).waitFor();
      assert.match(await a.locator('#begin').textContent(),/户外街访/);
      await gate.screenshot({path:join(dir,'original-card.png')});
      await releaseOpening(gate);
    }
    assert.deepEqual(errors,[]);
    console.log(width,'OK',data.paths.length);
    records.push({width,paths:data.paths.length,url});
    await c.close();
  }
  await writeFile(join(dir,'checks.json'),JSON.stringify(records,null,2));
}finally{await browser.close();}

async function releaseOpening(page){
  const api=player+'/rpg-app/api/authoring/presentations/';
  const url=page.frames().map(f=>f.url()).find(u=>u.startsWith(api+'frames/'));
  assert.ok(url,'missing local presentation');
  const token=url.slice((api+'frames/').length);
  assert.match(token,/^[a-f0-9]{48}$/);
  const res=await page.request.post(api+'release',{headers:{Origin:player,'X-Authoring-Request':'1'},
    data:{token},maxRedirects:0});
  assert.ok(res.ok()&&(await res.json()).released);
  await page.close();
}
