// Run only against a disposable two-port R7 hall with no provider. No production hosts.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'participant-browser-'));
const [web,app]=process.argv.slice(2);
assert.ok([web,app].every(v=>/^[1-9]\d{3,4}$/.test(v)&&Number(v)<=65535)&&web!==app);
const origin='http://127.0.0.1:'+web,player='http://127.0.0.1:'+app;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const btn=(fr,name)=>fr.getByRole('button',{name,exact:true});
const results=[];
console.log('Local evidence',dir);
try{
  for(const width of [1365,390])await visit(width);
  await writeFile(join(dir,'checks.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}

async function visit(width){
  const key='participant-'+width;
  const c=await browser.newContext({viewport:{width,height:width>400?890:844}});
  c.setDefaultTimeout(30000);
  await c.route('**/*',r=>[origin,player].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  let page;
  const errors=[],writes=[],reads=[];
  c.on('response',r=>{
    if(r.url().includes('/chat/api/'))reads.push([r.status(),new URL(r.url()).pathname.split('/').at(-1)]);
  });
  c.on('page',pg=>pg.on('pageerror',e=>errors.push(e.message)));
  const activity=[];
  c.on('response',async r=>{
    const part=new URL(r.url()).pathname.split('/').at(-1);
    if(!['send','ask-participant','memory-palace','history-window','rolling-summary'].includes(part))return;
    const o=await r.json().catch(()=>({}));
    activity.push([part,r.status(),o.sessionRevision??o.revision,o.busy,o.compatible,o.enabled,
      o.pendingOperationId?'pending':'',o.turns?.length]);
  });
  const snap=name=>page.screenshot({path:join(dir,key+'-'+name+'.png')});
  try{
    const card='卡牌商店模拟器';
    const p=await c.newPage();
    const catalog=await (await c.request.get(origin+'/rpg-hall.json',{maxRedirects:0})).json();
    const item=catalog.entries.find(t=>t.name===card+' · 完整版');
    const root=origin+'/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
    const status=await (await c.request.get(root+'status',{maxRedirects:0})).json();
    assert.ok(status.mode==='controlled-simulation'&&status.managedChannel==='simulation'&&
      status.offlineSimulation===true&&status.providerEnabled===false&&status.managedParticipant===true);
    await p.goto(origin+'/rpg');
    await p.getByRole('searchbox').fill(card);
    const link=p.getByRole('link',{name:'进入'+item.name,exact:true});
    assert.equal(new URL(await link.getAttribute('href')).origin,player);
    await link.click();
    const a=p.frameLocator('iframe').first();
    for(const id of ['quick0','start','next2','next3','handoff'])await a.locator('#'+id).click();
    [page]=await Promise.all([c.waitForEvent('page'),btn(p,'带入聊天草稿').click()]);
    const f=page.frameLocator('iframe').first();
    const input=f.getByLabel('对话输入'),desk=f.locator('.managed-entry'),dialog=f.locator('.managed-dialog');
    const stories=f.locator('article .model-output');
    let sessionId;
    page.on('request',r=>{
      if(r.url().startsWith(root+'sessions/')&&r.url().endsWith('/managed/enable'))sessionId=r.url().slice(root.length).split('/')[1];
      if(r.method()==='POST'&&r.url().startsWith(root))writes.push(new URL(r.url()).pathname.split('/').at(-1));
    });
    await input.waitFor();
    await btn(f,'本机模拟').waitFor();
    assert.match(await input.inputValue(),/8000/);
    await releaseOpening(p);
    await desk.click();
    const mode=width===390?'固定回应':'独立人物（模拟）';
    await dialog.getByRole('radio',{name:mode,exact:true}).check();
    await dialog.locator('fieldset:not(:disabled)').filter({hasText:'选择本局来访'}).waitFor();
    await snap('setup');
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    await btn(f,'发送').click();
    await stories.first().waitFor();
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    const checkFit=async()=>{
      assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll('.visit-panel,.managed-review,.visit-time,.visit-history,.managed-speaker,.managed-buttons')]
        .every(x=>x.scrollWidth<=x.clientWidth+1)),'panel overflow');
    };
    async function confirm(label,lose=false){
      if(label)await btn(dialog,'预览'+label).click();
      const count=writes.filter(k=>k==='confirm').length;
      if(lose)await page.route('**/managed/confirm',async route=>{
        const response=await route.fetch({maxRetries:0,maxRedirects:0});
        assert.equal(response.status(),200);
        await route.abort('failed');
      },{times:1});
      await btn(dialog,'确认执行').click();
      if(lose)await btn(dialog,'核对本次操作').click();
      await btn(dialog,'确认执行').waitFor({state:'detached'});
      await dialog.getByRole('status').filter({hasText:'已完成'}).waitFor();
      assert.equal(writes.filter(k=>k==='confirm').length,count+1);
    }
    const panel=dialog.locator('.visit-panel');
    const decision=async(text,time)=>{
      await panel.locator('h3').filter({hasText:text}).waitFor();
      assert.equal(await panel.locator('.visit-time strong').innerText(),time);
      assert.doesNotMatch(await dialog.innerText(),/确认包装完好就想买|不准备购买|不愿久等/);
      await checkFit();
    };
    const advance=async n=>{
      await f.locator('.managed-strip .managed-next').click();
      await stories.nth(n-1).waitFor();
      await desk.click();
    };
    await desk.click();
    for(const label of ['购置收银台','购置一格卡包架','购入两包标准散包','将两包移到货架','报价每包 25 元'])await confirm(label);
    const lockSale=async()=>assert.equal(await btn(dialog,'预览当面收款 25 元并交出一包').isDisabled(),true);
    await lockSale();
    await close();
    await advance(2);
    await decision('尚未表态','09:00');
    await btn(panel,'问问顾客').click();
    await decision('想先看','09:00');
    await btn(panel,'预览 · 展示外包装').click({trial:true});
    await snap('request');
    await close();
    await advance(3);
    await decision('想先看','09:00');
    await btn(panel,'预览 · 展示外包装').click();
    await dialog.locator('.managed-review').filter({hasText:'09:05'}).waitFor();
    await btn(dialog,'取消提案').click();
    await btn(dialog,'取消提案').waitFor({state:'hidden'});
    await decision('想先看','09:00');
    await confirm('展示外包装');
    await decision('已经看过','09:05');
    await btn(panel,'再问问顾客').click();
    await decision('愿按本次报价','09:05');
    const direct=btn(panel,'预览 · 当面收款 25 元并交出一包');
    await direct.click({trial:true});
    await panel.locator('summary').click();
    await snap('accepted');
    await direct.click();
    const expected=dialog.locator('.managed-review').filter({hasText:'3495 元'});
    await expected.waitFor();
    const entries=expected.locator('.managed-values > div');
    const price=await entries.allInnerTexts();
    assert.equal(price.length,4);
    assert.match(price.join(' '),/3470 元\s*→\s*3495 元/u);
    await btn(dialog,'取消提案').click();
    await btn(dialog,'取消提案').waitFor({state:'hidden'});
    await decision('愿按本次报价','09:05');
    assert.equal(await btn(panel,'再问问顾客').count(),0);
    await close();
    assert.match(await desk.innerText(),/3470 元/);
    await input.fill('按刚才的报价卖给他一包');
    await btn(f,'提议行动').click();
    await dialog.locator('.managed-review').filter({hasText:'3495 元'}).waitFor();
    assert.deepEqual(await entries.allInnerTexts(),price);
    await checkFit();await snap('review');
    await page.reload();
    await btn(f,'查看提案').click();
    await confirm(null,width===390);
    await decision('双方已确认','09:05');
    await btn(dialog,'让到店顾客先开口').click();
    const speech=dialog.locator('.managed-speaker');
    await btn(speech,'采用到下轮').waitFor();
    assert.match(await speech.innerText(),/付了 25 元/);
    assert.doesNotMatch(await speech.innerText(),/毛利|3495|现金/);
    await btn(speech,'采用到下轮').click();
    await speech.getByText(/已采用，等待续写/).waitFor();
    await close();
    await advance(4);
    await dialog.getByText('本轮依据',{exact:true}).click();
    await dialog.getByText('查看当时的登记状态',{exact:true}).click();
    await dialog.locator('.basis-table').filter({hasText:'双方已确认'}).first().waitFor();
    await checkFit();
    await close();
    await page.reload();
    await stories.nth(3).waitFor();
    assert.match(await desk.innerText(),/3495 元/);
    await snap('paid');
    assert.equal(writes.filter(k=>k==='confirm').length,7);
    await enableFork(page,root,sessionId);
    await stories.nth(3).waitFor();
    await btn(f,'⑂ 分支').nth(2).click();
    await btn(f,'创建并进入').click();
    const originNote=f.locator('.route-origin').filter({hasText:'从原对话第 3 回合延续的分支'});
    await originNote.waitFor();
    const opened=reads.findLast(([code,id])=>code===200&&id.startsWith('branch-'));
    assert.ok(opened);
    const saved=async id=>(await (await page.request.get(root+'sessions/'+id,{maxRedirects:0})).json());
    const branch=await saved(opened[1]);
    assert.equal(branch.parentId,sessionId);assert.equal(branch.turns.length,3);
    await page.reload();
    await originNote.waitFor();
    await stories.nth(2).waitFor();
    await desk.click();
    await decision('想先看','09:00');
    assert.equal(await btn(panel,'问问顾客').count(),0);
    await confirm('报价后等候 5 分钟');
    await btn(panel,'预览 · 展示外包装').click();
    const draft=dialog.locator('.managed-review');
    await draft.locator('.evo-deadline').waitFor();
    assert.match(await draft.innerText(),/09:10/);
    assert.match(await draft.innerText(),/报价失效/);
    await checkFit();
    await snap('deadline');
    await confirm(null);
    await decision('已经失效','09:10');
    await lockSale();
    await close();
    await advance(4);
    await decision('已经失效','09:10');
    await close();
    await page.reload();
    await originNote.waitFor();
    await stories.nth(3).waitFor();
    await desk.click();await decision('已经失效','09:10');await snap('expired');
    const totals=s=>['till','shelf','margin'].map(k=>parseInt(s.managed.rows.find(x=>x.key==='resource/'+k).value,10));
    const paid=await saved(sessionId),expired=await saved(opened[1]);
    assert.deepEqual(totals(paid),[3495,1,10]);assert.deepEqual(totals(expired),[3470,2,0]);
    assert.equal(writes.filter(k=>k==='ask-participant').length,2);
    assert.equal(writes.filter(k=>k==='confirm').length,9);
    assert.equal(writes.filter(k=>k==='explore').length,0);
    assert.deepEqual(errors,[]);
    results.push({key,mode,writes,price,paid:totals(paid),expired:totals(expired),original:paid.managed.participant,branch:expired.managed.participant});
    console.log(key,'OK');
  }catch(e){
    if(page)await snap('error').catch(()=>{});
    console.error('status reads',activity.slice(-22));
    if(page)console.error('rendered state',await page.frameLocator('iframe').first().locator('.managed-dialog').evaluate(el=>({
      scroll:el.scrollTop,text:el.innerText.slice(0,300),
      buttons:Array.from(el.querySelectorAll('button'),b=>[b.innerText,b.disabled]).slice(0,8)
    })).catch(()=>({})));
    console.error(key,'last requests',JSON.stringify(reads.slice(-24)),'errors',errors);
    if(page)console.error('messages',await page.frameLocator('iframe').first().locator('[role=alert],[role=status]').allInnerTexts().catch(()=>[]));
    throw e;
  }finally{await c.close();}
}

async function enableFork(page,root,id){
  assert.match(id,/^[a-zA-Z0-9-]+$/);
  async function api(path,data){
    const options={maxRedirects:0,headers:{Origin:origin},data};
    const res=data?await page.request.post(root+path,options):await page.request.get(root+path,{maxRedirects:0});
    const json=await res.json();
    assert.ok(res.ok(),path+': '+json.error);
    return json;
  }
  const pluginId='rpg.branch-save',catalog=await api('plugins'),p=catalog.plugins.find(i=>i.id===pluginId);
  const spec={pluginId,version:p.version,manifestSha256:p.manifestSha256,artifactSha256:p.artifactSha256};
  if(!p.installed)await api('plugins/'+pluginId+'/install',{...spec,expectedRegistryRevision:catalog.revision,operationId:crypto.randomUUID()});
  const path='sessions/'+id,s=await api(path);
  if(!s.managed.basis.used)throw Error('Expected a completed managed opening');
  const f=page.frameLocator('iframe').first();
  if(!p.installed)await page.reload();
  await btn(f,'插件').click();
  await f.getByRole('switch',{name:'分支存档：启用',exact:true}).click();
  await f.getByRole('switch',{name:'分支存档：停用',exact:true}).waitFor();
  assert.equal(await f.getByRole('switch',{name:'分支存档：停用',exact:true}).getAttribute('aria-checked'),'true');
  await page.reload();
  await page.frameLocator('iframe').first().locator('article .model-output').first().waitFor();
}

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
