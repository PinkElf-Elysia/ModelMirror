// Run only against a disposable two-port R8 hall with no provider. No production hosts.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'consent-browser-'));
const [web,app]=process.argv.slice(2);
assert.ok([web,app].every(v=>/^[1-9]\d{3,4}$/.test(v)&&Number(v)<=65535)&&web!==app);
const origin='http://127.0.0.1:'+web,player='http://127.0.0.1:'+app;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const btn=(fr,name)=>fr.getByRole('button',{name,exact:true});
const results=[];
console.log('Local evidence',dir);
try{
  for(const width of [1365,390])for(const accepted of [true,false])await visit(width,accepted);
  await writeFile(join(dir,'checks.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}

async function visit(width,accepted){
  const key=(accepted?'bridge-':'lane-')+width;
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
    const card='直播';
    const p=await c.newPage();
    const catalog=await (await c.request.get(origin+'/rpg-hall.json',{maxRedirects:0})).json();
    const item=catalog.entries.find(t=>t.name===card+' · 完整版');
    const root=origin+'/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
    const status=await (await c.request.get(root+'status',{maxRedirects:0})).json();
    assert.ok(status.mode==='controlled-simulation'&&status.managedChannel==='simulation'&&
      status.offlineSimulation===true&&status.providerEnabled===false&&status.managedAgreement===true);
    await p.goto(origin+'/rpg');
    await p.getByRole('searchbox').fill(card);
    const link=p.getByRole('link',{name:'进入'+item.name,exact:true});
    const startLink=await link.getAttribute('href');
    assert.equal(new URL(startLink).origin,player);
    await link.click();
    const a=p.frameLocator('iframe').first();
    for(const id of ['guide1','begin'])await a.locator('#'+id).click();
    await a.locator('#name').fill('许晴川');
    await a.locator('#origin').fill('24岁，成年，独立主播。');
    assert.equal(await a.locator('#scheduleState').inputValue(),'1');
    assert.equal(await a.locator('#consentState').inputValue(),'0');
    await a.locator('#toTab2').click();
    assert.equal(await a.locator('#playMode').inputValue(),'0');
    await a.locator('#preview').click();
    await a.locator('#handoff').click();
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
    const draft=await input.inputValue();
    for(const term of ['24岁','户外街访','20:30','纯真人'])assert.ok(draft.includes(term),term);
    await releaseOpening(p);
    await desk.click();
    const mode=accepted?'望澜桥 · 糖画摊':'灯市巷 · 茶摊';
    await dialog.getByRole('radio',{name:mode,exact:true}).check();
    await dialog.locator('fieldset:not(:disabled)').filter({hasText:'选择实验起点'}).waitFor();
    await snap('setup');
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),draft);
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
    const limit=()=>btn(dialog,'预览递麦问一句');
    const locked=async()=>assert.equal(await limit().isDisabled(),true);
    const advance=async n=>{
      await close();
      await f.locator('.managed-strip .managed-next').click();
      await stories.nth(n-1).waitFor();
      await desk.click();
    };
    const decision=async text=>{
      await panel.locator('h3').filter({hasText:text}).waitFor();
      assert.equal(await panel.locator('.visit-time strong').innerText(),'20:30');
      assert.doesNotMatch(await dialog.innerText(),/undefined|NaN|至 .* 有效/);
      await checkFit();
    };
    await desk.click();
    await locked();await checkFit();
    await confirm('模拟开播');
    await locked();
    if(width===390){
      await close();
      await input.fill('告诉摊主我正在直播，只想递麦问一句，不拍脸。');
      await btn(f,'提议行动').click();
      await dialog.locator('.managed-review').filter({hasText:'向摊主说明'}).waitFor();
      await checkFit();
      await confirm(null);
    }else await confirm('向摊主说明直播与递麦范围');
    await decision('尚未表态');await locked();
    await advance(2);
    await decision('尚未表态');
    const ask=btn(panel,'询问摊主是否愿意');
    await ask.click();
    const result=accepted?'同意接麦一次':'这次不接受采访';
    await decision(result);
    const allowed=btn(panel,accepted?'预览 · 递麦问一句':'预览 · 转拍街景空镜');
    await allowed.click({trial:true});
    await snap('response');
    await advance(3);
    await decision(result);
    assert.equal(await ask.count(),0);
    if(accepted){
      await btn(panel,'预览 · 递麦问一句').click();
      await btn(dialog,'取消提案').click();
      await btn(dialog,'取消提案').waitFor({state:'detached'});
      await decision(result);
      await close();
      await input.fill('只递麦问一句，不拍正脸。');
      await btn(f,'提议行动').click();
      await dialog.locator('.managed-review').filter({hasText:'递麦问一句'}).waitFor();
      await btn(dialog,'确认执行').click({trial:true});
      await checkFit();await snap('review');
      await page.reload();
      await btn(f,'查看提案').click();
      await confirm(null,width===390);
      await decision('双方已确认');
      await locked();
      await btn(dialog,'让摊主先开口').click();
      const speech=dialog.locator('.managed-speaker');
      await btn(speech,'采用到下轮').waitFor();
      assert.match(await speech.innerText(),/接过话筒/);
      await btn(speech,'采用到下轮').click();
      await speech.getByText(/已采用，等待续写/).waitFor();
    }else{
      await locked();
      await allowed.click();
      await dialog.locator('.managed-review').filter({hasText:'转拍街景空镜'}).waitFor();
      await confirm(null);
      assert.equal(await allowed.count(),0);
      await locked();
    }
    await advance(4);
    await decision(accepted?'双方已确认':result);
    await dialog.getByText('本轮依据',{exact:true}).click();
    await dialog.getByText('查看当时的登记状态',{exact:true}).click();
    await dialog.locator('.basis-table').filter({hasText:accepted?'双方已确认':result}).first().waitFor();
    await checkFit();
    await close();
    await page.reload();
    await stories.nth(3).waitFor();
    await stories.nth(3).evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
    await snap('chat');
    await desk.click();
    await decision(accepted?'双方已确认':result);
    await locked();assert.equal(await ask.count(),0);
    await dialog.locator('summary').filter({hasText:'行动记录'}).click();
    await dialog.locator('.managed-log').first().scrollIntoViewIfNeeded();
    await checkFit();await snap('receipts');
    const saved=async id=>(await (await page.request.get(root+'sessions/'+id,{maxRedirects:0})).json());
    const final=await saved(sessionId);
    assert.equal(final.turns[0].input??final.turns[0].user,draft);
    assert.equal(final.managed.events.length,3);
    assert.equal(final.managed.events.filter(e=>e.decision).length,Number(accepted));
    assert.equal(writes.filter(k=>k==='ask-participant').length,1);
    assert.equal(writes.filter(k=>k==='confirm').length,3);
    assert.equal(writes.filter(k=>k==='explore').length,0);
    assert.deepEqual(errors,[]);
    await close();
    if(width===1365){
      await enableFork(page,root,sessionId);
      await stories.nth(3).waitFor();
      await btn(f,'⑂ 分支').nth(2).click();
      await btn(f,'创建并进入').click();
      await f.locator('.route-origin').filter({hasText:'从原对话第 3 回合延续的分支'}).waitFor();
      await stories.nth(2).waitFor();
      await desk.click();
      await decision(result);
      assert.equal(await ask.count(),0);
      // A newly opened branch blocks all writes until its own history,
      // summary and memory status reads finish. Wait for an unrelated legal
      // button before distinguishing consent denial from this loading gate.
      await btn(dialog,'预览结束本场直播').click({trial:true});
      assert.equal(await limit().isDisabled(),!accepted);
      assert.deepEqual(errors,[]);
    }
    results.push({key,mode,startLink,writes,sessionId,root,
      headers:final.turns.map(t=>Array.from(t.html.matchAll(/<summary>([^<]+)<\/summary>/g),m=>m[1])),
      answer:final.managed.participant,events:final.managed.events});
    console.log(key,'OK',startLink);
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
