// Operator-run smoke test. Creates local saves but admits only our
// isolated, offline hall. Playwright is supplied by the operator, not shipped.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'browser-'));
const [web='19361',app='19362',flag]=process.argv.slice(2);
const boundary=flag==='--managed-boundary';
const dialogue=boundary||flag==='--managed-dialogue';
assert.ok(flag===undefined||flag==='--managed-trial'||dialogue);
const trial=flag==='--managed-trial'||dialogue;
assert.ok([web,app].every(v=>/^[1-9]\d{3,4}$/.test(v)&&Number(v)<=65535)&&web!==app);
const origin='http://127.0.0.1:'+web,player='http://127.0.0.1:'+app;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const result=[];
try {
  if(trial)await checkStore();
  for(const late of [false,true]) {
    const label=late?'late':'on-time', errors=[], writes=[];
    const c=await browser.newContext({viewport:{width:1365,height:890}});
    c.setDefaultTimeout(15000);
    await c.route('**/*',r=>[origin,player].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
    c.on('page',pg=>pg.on('pageerror',e=>errors.push(e.message)));
    const p=await c.newPage();
    const catalog=await (await c.request.get(origin+'/rpg-hall.json',{maxRedirects:0})).json();
    const item=catalog.entries.find(t=>t.name==='刀剑神域 · 完整版');
    const root=origin+'/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
    const status=await (await c.request.get(root+'status',{maxRedirects:0})).json();
    if(trial)assert.ok(status.mode==='controlled-simulation'&&status.managedChannel==='simulation'&&
      status.offlineSimulation===true&&status.providerEnabled===false);
    else assert.ok(status.mode==='offline-only'&&status.offlineSimulation&&!status.providerEnabled);
    if(boundary)assert.equal(status.managedBoundary,true);
    const snap=async(page,name)=>page.screenshot({path:join(dir,label+'-'+name+'.png')});
    const btn=(fr,name)=>fr.getByRole('button',{name,exact:true});
    await p.goto(origin+'/rpg');
    await p.getByRole('searchbox').fill('刀剑神域');
    const link=p.getByRole('link',{name:'进入'+item.name,exact:true});
    const target=await link.getAttribute('href');
    assert.equal(new URL(target).origin,player);
    await link.click();
    const a=p.frameLocator('iframe').first();
    await a.locator('#adopt').click();
    await a.locator('#seed').fill('我在灰陶巷寄修铺核对两盏纸灯，现在 15:40。两张近似的收据中，甲件是我的，乙件我只代付了订钱。我和人在钟楼约好 16:00 见。');
    await a.locator('#next0').click();
    await a.locator('#role1').click();
    await a.locator('#period').selectOption({label:'初代SAO · 封闭期'});

    await a.locator('#place').fill('灰陶巷寄修铺');
    await a.locator('#aim').fill('核对收条并于 16:00 到钟楼赴约');
    await a.locator('#next1').click();
    await a.locator('#next2').click();
    await a.locator('#handoff').click();
    const [page]=await Promise.all([c.waitForEvent('page'),btn(p,'带入聊天草稿').click()]);
    const f=page.frameLocator('iframe').first();
    const opened=captureOpening(page,root);
    const input=f.getByLabel('对话输入');
    if(late)await page.setViewportSize({width:390,height:844});
    page.on('request',r=>{
      if(r.method()==='POST'&&r.url().startsWith(root))writes.push(new URL(r.url()).pathname.split('/').at(-1));
    });
    await input.waitFor();
    if(trial)await btn(f,'本机模拟').waitFor();
    const opening=await input.inputValue();
    assert.ok(opening.includes('15:40')&&opening.includes('16:00'));
    assert.ok(opening.includes('来取修件的旅人')&&opening.includes('灰陶巷')&&opening.includes('钟楼'));
    if(boundary)await releaseOpening(p);
    const desk=f.locator('.managed-entry'),dialog=f.locator('.managed-dialog');
    await desk.click();
    await btn(f,'确认启用托管').waitFor();
    await snap(page,'conditions');
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),opening);
    await btn(f,'发送').click();
    await f.locator('article .model-output').first().waitFor();
    if(boundary)await enableWindow(page,root,opened());
    await f.locator('.managed-intent').waitFor();
    const pending=async text=>{await input.fill(text);await btn(f,'提议行动').click();await dialog.waitFor();};
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    await pending('乙件订钱是我付的，我一起拿走');
    await dialog.getByText(/尚无物主的代领授权/).first().waitFor();
    assert.equal(await btn(f,'确认执行').count(),0);
    await close();
    await pending('先把我自己那件的余款结了');
    await btn(f,'确认执行').waitFor();
    await dialog.locator('.chat-primary:enabled').waitFor();
    await snap(page,'proposal');
    await page.reload();
    await btn(f,'查看提案').click();
    assert.ok((await dialog.innerText()).includes('先把我自己那件的余款结了'));
    assert.equal(writes.filter(k=>k==='send').length,1);

    const commit=async(label)=>{
      if(label)await btn(f,'预览'+label).click();
      await btn(f,'确认执行').click();
      await btn(f,'确认执行').waitFor({state:'detached'});
      await dialog.getByRole('status').waitFor();
    };
    if(late) {
      // Drop exactly the first confirmation response after the server has saved
      // it. Reconcile with the original ID using GET only.
      await page.route('**/managed/confirm',async route=>{
        const response=await route.fetch({maxRetries:0,maxRedirects:0});
        assert.equal(response.status(),200);
        await route.abort('failed');
      },{times:1});
      await btn(f,'确认执行').click();
      await btn(dialog,'核对本次操作').click();
    } else await commit();
    await dialog.getByText(/已完成「付清甲件余款」/).waitFor();
    await dialog.locator('[aria-label="预览领取甲件"]:enabled').waitFor();
    assert.equal(await input.inputValue(),'');
    await snap(page,'actions');
    await commit('领取甲件');
    await commit('签收甲件');
    if(late)await commit('在铺里等候');
    await commit('步行去钟楼赴约');
    await dialog.getByText(/行动记录 · /).click();
    await snap(page,'receipts');
    assert.equal(await dialog.locator('.managed-log').count(),late?5:4);
    assert.equal(writes.filter(k=>k==='send').length,1);
    assert.equal(writes.filter(k=>k==='confirm').length,late?5:4);
    await close();
    assert.equal(await input.inputValue(),'');
    const spoken=dialogue?await hear(page,f,'钟楼赴约者',label,writes):null;
    await f.locator('.managed-strip .managed-next').click();
    await f.locator('article .model-output').nth(1).waitFor();
    const second=f.locator('article .model-output').nth(1);
    const timed=late?'16:10 · 迟到 10 分钟':'16:00 · 准时';
    assert.ok((await second.textContent()).includes(timed));
    await second.getByText('五界往来账',{exact:true}).scrollIntoViewIfNeeded();
    await snap(page,'story');
    assert.equal(writes.filter(k=>k==='send').length,2);
    assert.ok((await second.textContent()).includes(late?'你来迟了':'正赶上约定'));
    assert.equal(await f.locator('.managed-strip').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await page.reload();
    await f.locator('article .model-output').nth(1).waitFor();
    assert.equal(await desk.innerText().then(x=>x.includes('30 珂尔')),true);
    if(dialogue)await verifySpoken(page,f,label,spoken);
    if(trial) {
      await f.getByText(/离线模拟 · 剩余/).waitFor();
      await desk.click();
      await dialog.getByText('事件依据与人物所知',{exact:true}).click();
      const facts=dialog.locator('.managed-evidence');
      const observer=facts.locator('.managed-observers');
      await observer.waitFor();
      assert.ok((await facts.innerText()).includes(timed));
      assert.match(await observer.innerText(),/钟楼赴约者[\s\S]*一盏纸灯/);
      assert.doesNotMatch(await observer.innerText(),/乙件|寄修|掌柜|等候|代领|余额|珂尔/);
      assert.equal(await facts.locator('.managed-alternative').count(),late?1:0);
      if(late)assert.match(await facts.locator('.managed-alternative').innerText(),/等候.*10 分钟.*16:00/);
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await snap(page,'evidence');
      if(boundary)await verifyBasis(dialog,page,label+'-opening',spoken.line,2,timed);
      await close();
    }
    await input.fill('核对一下我的随身余额。');
    await btn(f,'发送').click();
    const last=f.locator('article .model-output').nth(2);
    await last.waitFor();
    assert.match(await last.textContent(),/30 珂尔/);
    assert.match(await last.textContent(),new RegExp(timed));
    await last.getByText('现场与日程',{exact:true}).scrollIntoViewIfNeeded();
    await snap(page,'restored');
    assert.equal(writes.filter(k=>k==='send').length,3);
    if(trial) {
      assert.equal(writes.filter(k=>k==='propose').length,late?6:5);
      if(late)assert.match(await last.textContent(),/若省去「在铺里等候」共 10 分钟/);
      const now=await (await c.request.get(root+'status',{maxRedirects:0})).json();
      assert.equal(now.budget.used-status.budget.used,dialogue?8:7);
    }
    if(boundary){
      await input.fill('在长椅边又停了一会儿。');
      await btn(f,'发送').click();
      await f.locator('article .model-output').nth(3).waitFor();
      await page.reload();
      await f.locator('article .model-output').nth(3).waitFor();
      await desk.click();
      await verifyBasis(dialog,page,label+'-history',spoken.line,4,'第 2、3 轮');
      await close();
      assert.equal(writes.filter(k=>k==='send').length,4);
    }
    assert.deepEqual(errors,[]);
    result.push({label,url:page.url(),opening,arrival:timed,writes,errors,...(dialogue?{spoken}:{})});
    console.log(label,page.url(),timed);
    await c.close();
  }
  await writeFile(join(dir,'result.json'),JSON.stringify(result,null,2));
  console.log('Browser evidence',dir);
}finally{await browser.close();}

// The second pack uses its published startup form as well. Only adopt its
// initial conditions there. All six changes are made inside the chat host.
async function checkStore() {
  const c=await browser.newContext({viewport:{width:1180,height:860}});
  try{
    c.setDefaultTimeout(15000);
    await c.route('**/*',r=>[origin,player].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
    const errors=[],writes=[];
    c.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    const p=await c.newPage();
    const catalog=await (await c.request.get(origin+'/rpg-hall.json',{maxRedirects:0})).json();
    const item=catalog.entries.find(t=>t.name==='卡牌商店模拟器 · 完整版');
    const root=origin+'/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
    const status=async()=> (await c.request.get(root+'status',{maxRedirects:0})).json();
    const before=await status();
    if(boundary)assert.equal(before.managedBoundary,true);
    assert.ok(before.mode==='controlled-simulation'&&before.managedChannel==='simulation'&&
      before.offlineSimulation===true&&before.providerEnabled===false);
    const btn=(host,name)=>host.getByRole('button',{name,exact:true});
    await p.goto(origin+'/rpg');
    await p.getByRole('searchbox').fill('卡牌商店模拟器');
    const link=p.getByRole('link',{name:'进入'+item.name,exact:true});
    assert.equal(new URL(await link.getAttribute('href')).origin,player);
    await link.click();
    const a=p.frameLocator('iframe').first();
    for(const id of ['quick0','start','next2','next3','handoff'])await a.locator('#'+id).click();
    const [page]=await Promise.all([c.waitForEvent('page'),btn(p,'带入聊天草稿').click()]);
    const opened=captureOpening(page,root);
    const snap=name=>page.screenshot({path:join(dir,'store-'+name+'.png')});
    const f=page.frameLocator('iframe').first();
    const input=f.getByLabel('对话输入'),desk=f.locator('.managed-entry'),dialog=f.locator('.managed-dialog');
    page.on('request',r=>{
      if(r.method()==='POST'&&r.url().startsWith(root))writes.push(new URL(r.url()).pathname.split('/').at(-1));
    });
    await input.waitFor();
    const opening=await input.inputValue();
    assert.match(opening,/卡牌商店模拟器/);
    assert.match(opening,/8000/);
    if(boundary)await releaseOpening(p);
    await btn(f,'本机模拟').waitFor();
    await desk.click();
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),opening);
    await btn(f,'发送').click();
    const stories=f.locator('article .model-output');
    await stories.first().waitFor();
    if(boundary)await enableWindow(page,root,opened());
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    async function confirm(label){
      if(label)await btn(f,'预览'+label).click();
      await btn(f,'确认执行').click();
      await btn(f,'确认执行').waitFor({state:'detached'});
      await dialog.getByRole('status').waitFor();
    }
    await desk.click();
    for(const label of ['购置收银台','购置一格卡包架','购入两包标准散包','将两包移到货架'])await confirm(label);
    await close();
    await input.fill('报价每包25元');
    await btn(f,'提议行动').click();
    await confirm();
    await close();
    const quote=dialogue?await hear(page,f,'到店顾客','quoted',writes):null;
    await f.locator('.managed-strip .managed-next').click();
    await stories.nth(1).waitFor();
    assert.match(await stories.nth(1).textContent(),/已报价 · 未成交/);
    assert.match(await desk.innerText(),/3470 元/);
    await page.reload();
    await stories.nth(1).waitFor();
    if(dialogue)await verifySpoken(page,f,'quoted',quote);
    await desk.click();
    const evidence=dialog.getByText('事件依据与人物所知',{exact:true});
    const known=dialog.locator('.managed-observers');
    await evidence.click();
    assert.match(await known.innerText(),/听到店主报价/);
    assert.doesNotMatch(await known.innerText(),/收到一包|现金|毛利|3470/);
    await snap('quoted');
    if(boundary){
      await verifyBasis(dialog,page,'store-quote',quote.line,2,'未成交');
      await close();
      await input.fill('接着看看外封，先不收款。');
      await btn(f,'发送').click();
      await stories.nth(2).waitFor();
      assert.match(await desk.innerText(),/3470 元/);
      await desk.click();
    }else await dialog.getByText('可用行动',{exact:true}).click();
    const sale='确认顾客已当面支付 25 元并交出一包';
    await confirm(sale);
    assert.ok(await btn(f,'预览'+sale).isDisabled());
    await close();
    const paid=dialogue?await hear(page,f,'到店顾客','paid',writes):null;
    await f.locator('.managed-strip .managed-next').click();
    const settled=stories.nth(boundary?3:2);
    await settled.waitFor();
    await page.reload();
    await settled.waitFor();
    assert.match(await settled.textContent(),/当面收款并交货/);
    assert.match(await desk.innerText(),/3495 元/);
    if(dialogue){
      await verifySpoken(page,f,'paid',paid);
      const earlier=f.locator('article .managed-spoken blockquote').first();
      assert.equal(await earlier.textContent(),quote.line);
      // Long shops can skip layout of an older article until the next paint.
      await earlier.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await earlier.waitFor({state:'visible'});
      assert.equal(await earlier.innerText(),quote.line);
      assert.match(await settled.textContent(),/封边/);
    }
    await desk.click();
    await evidence.click();
    assert.match(await known.innerText(),/收到一包/);
    assert.doesNotMatch(await known.innerText(),/现金|毛利|3495/);
    await snap('paid');
    await dialog.getByText('当前状态',{exact:true}).click();
    const facts=await dialog.locator('.managed-values').first().innerText();
    assert.match(facts,/架上可售\s+1 包/);
    assert.match(facts,/商品毛利\s+10 元/);
    await snap('stock');
    assert.equal(writes.filter(k=>k==='confirm').length,6);
    assert.equal(writes.filter(k=>k==='send').length,boundary?4:3);
    if(boundary){
      // The host moves its existing open desktop sidebar to a modal on
      // narrow screens. Dismiss it first and check the same desk survived.
      await page.setViewportSize({width:390,height:844});
      await f.getByRole('button',{name:'关闭会话列表',exact:true}).click();
      await verifyBasis(dialog,page,'store-resized',quote.line,4,paid.line.slice(1,-1));
      await close();
      await page.reload();
      await settled.waitFor();
      await desk.click();
      await verifyBasis(dialog,page,'store-paid',quote.line,4,paid.line.slice(1,-1));
      await close();
    }
    assert.equal((await status()).budget.used-before.budget.used,boundary?8:dialogue?7:5);
    assert.deepEqual(errors,[]);
    result.push({label:'store',url:page.url(),opening,writes,errors,...(dialogue?{quote,paid}:{})});
    console.log('store',page.url(),'3470 → 3495');
  } finally {await c.close();}
}

// Force-closing an entire test browser bypasses the author's pagehide.
// Release only the loaded opening in this browser before that can happen.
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

function captureOpening(page,root){
  let id;
  if(boundary)page.on('request',r=>{
    if(r.url().startsWith(root+'sessions/')&&r.url().endsWith('/managed/enable'))id=r.url().slice(root.length).split('/')[1];
  });
  return ()=>id;
}

// Explicitly grant the ordinary history plugin to this new test save only.
async function enableWindow(page,root,id){
  assert.match(id,/^[a-zA-Z0-9-]+$/);
  async function api(path,data){
    const options={maxRedirects:0,headers:{Origin:origin},data};
    const res=data?await page.request.post(root+path,options):await page.request.get(root+path,{maxRedirects:0});
    const json=await res.json();
    assert.ok(res.ok(),path+': '+json.error);
    return json;
  }
  const pluginId='rpg.history-window',catalog=await api('plugins'),p=catalog.plugins.find(i=>i.id===pluginId);
  const spec={pluginId,version:p.version,manifestSha256:p.manifestSha256,artifactSha256:p.artifactSha256};
  if(!p.installed)await api('plugins/'+pluginId+'/install',{...spec,expectedRegistryRevision:catalog.revision,operationId:crypto.randomUUID()});
  const path='sessions/'+id,s=await api(path);
  if(!s.managed.basis.used)throw Error('Expected a completed managed opening');
  await api(path+'/plugins/'+pluginId+'/enable',{...spec,permissions:p.permissions,expectedRegistryRevision:(await api('plugins')).revision,
    sessionId:id,expectedSessionRevision:s.revision,operationId:crypto.randomUUID()});
  await page.reload();
  await page.frameLocator('iframe').first().locator('article .model-output').first().waitFor();
}

async function verifyBasis(dialog,page,label,line,turn,detail){
  await dialog.getByText('本轮依据',{exact:true}).click();
  const basis=dialog.locator('.managed-basis');
  await basis.waitFor({state:'visible'});
  const text=await basis.innerText();
  for(const token of [line.slice(1,-1),'第 '+turn+' 轮旁白','提案须由你确认后才执行'])
    assert.ok(text.includes(token),token);
  await basis.getByText('查看当时的登记状态',{exact:true}).click();
  assert.ok((await basis.innerText()).includes(detail),detail);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await basis.getByText('查看当时的登记状态',{exact:true}).click();
  await basis.locator('blockquote').first().evaluate(el=>el.scrollIntoView({block:'center'}));
  assert.ok(await dialog.evaluate(el=>Math.abs(el.querySelector('header').getBoundingClientRect().top-
    el.getBoundingClientRect().top-el.clientTop)<1.5));
  await page.screenshot({path:join(dir,label+'-basis.png')});
}

async function hear(page,f,name,slot,writes){
  const desk=f.locator('.managed-entry'),dialog=f.locator('.managed-dialog');
  const input=f.getByLabel('对话输入');
  const late=slot==='late';
  const note='尚未发送的草稿，不能交给人物。';
  const prior=writes.filter(x=>x==='speak').length;
  const go=label=>dialog.getByRole('button',{name:label,exact:true}).click();
  if(late)await input.fill(note);
  await desk.click();
  if(late)await page.route('**/managed/speak',async r=>{
    const response=await r.fetch({maxRetries:0,maxRedirects:0});
    assert.equal(response.status(),200);
    await r.abort('failed');
  },{times:1});
  await go('让'+name+'先开口');
  if(late)await go('核对本次操作');
  const speaker=dialog.locator('.managed-speaker');
  await speaker.locator('button.chat-primary:enabled').waitFor();
  const line=await speaker.locator('blockquote').innerText();
  assert.equal(await f.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
  assert.equal(await f.locator('.managed-strip .managed-next').isDisabled(),true);
  assert.equal(await dialog.locator('.managed-list button:enabled').count(),0);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const sources=await speaker.locator('.managed-citations').innerText();
  assert.doesNotMatch(sources+line,/草稿|余额|毛利|进货|寄修|柜台|代领|等待|乙件|3470|3495/);
  if(slot==='quoted'){
    assert.match(sources,/报价/);
    assert.doesNotMatch(line+sources,/付了|收到一包/);
  }else if(slot==='paid'){
    assert.match(sources,/收到一包/);
    assert.match(line,/拿到了/);
  }else{
    assert.match(sources,late?/16:10.*迟到 10 分钟/:/16:00.*准时/);
    assert.match(line,late?/晚了10分钟/:/正点/);
  }
  await page.screenshot({path:join(dir,slot+'-candidate.png')});
  if(late||slot==='quoted'){
    await page.reload();
    await desk.click();
    assert.equal(await speaker.locator('blockquote').innerText(),line);
    assert.equal(await input.inputValue(),late?note:'');
  }
  await go('采用到下轮');
  await speaker.getByText(/已采用，等待续写/).waitFor();
  await go('关闭');
  await dialog.waitFor({state:'hidden'});
  if(late){
    assert.equal(await input.inputValue(),note);
    assert.ok(await f.locator('.managed-strip .managed-next').isDisabled());
    await input.fill('');
  }
  assert.equal(writes.filter(x=>x==='speak').length,prior+1);
  assert.equal(writes.filter(x=>x==='adopt-speech').length,prior+1);
  return {line,sources};
}

async function verifySpoken(page,f,slot,spoken){
  const i=slot==='paid'?1:0;
  const row=f.locator('article .managed-spoken').nth(i);
  await row.waitFor();
  // Ordinary chat virtualizes offscreen turns with content-visibility.
  // Read visible text only after scrolling that actual turn into view.
  await row.scrollIntoViewIfNeeded();
  await row.locator('blockquote').waitFor({state:'visible'});
  assert.equal(await f.locator('article .managed-spoken').count(),i+1);
  assert.equal(await row.locator('blockquote').innerText(),spoken.line);
  assert.ok(!(await f.locator('article .model-output').nth(i+1).textContent()).includes(spoken.line.slice(1,-1)));
  await row.locator('summary').click();
  assert.equal(await row.locator('.managed-citations').innerText(),spoken.sources);
  await row.evaluate(el=>el.scrollIntoView({block:'center'}));
  assert.ok(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.screenshot({path:join(dir,slot+'-spoken.png')});
}
