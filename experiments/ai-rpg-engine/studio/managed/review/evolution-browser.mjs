// Run only against a disposable two-port R6 hall with no provider. No production hosts.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'evolution-browser-'));
const [web,app]=process.argv.slice(2);
assert.ok([web,app].every(v=>/^[1-9]\d{3,4}$/.test(v)&&Number(v)<=65535)&&web!==app);
const origin='http://127.0.0.1:'+web,player='http://127.0.0.1:'+app;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const btn=(fr,name)=>fr.getByRole('button',{name,exact:true});
const results=[];
console.log('Local evidence',dir);
try{
  for(const width of [1365,390])for(const shop of [false,true])await visit(shop,width);
  await writeFile(join(dir,'checks.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}

async function visit(shop,width){
  const key=(shop?'shop':'tower')+'-'+width;
  const c=await browser.newContext({viewport:{width,height:width>400?890:844}});
  c.setDefaultTimeout(30000);
  await c.route('**/*',r=>[origin,player].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  let page;
  const errors=[],writes=[],reads=[];
  c.on('response',r=>{
    if(r.url().includes('/chat/api/'))reads.push([r.status(),new URL(r.url()).pathname.split('/').at(-1)]);
  });
  c.on('page',pg=>pg.on('pageerror',e=>errors.push(e.message)));
  const snap=name=>page.screenshot({path:join(dir,key+'-'+name+'.png')});
  try{
    const card=shop?'卡牌商店模拟器':'刀剑神域';
    const p=await c.newPage();
    const catalog=await (await c.request.get(origin+'/rpg-hall.json',{maxRedirects:0})).json();
    const item=catalog.entries.find(t=>t.name===card+' · 完整版');
    const root=origin+'/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
    const status=await (await c.request.get(root+'status',{maxRedirects:0})).json();
    assert.ok(status.mode==='controlled-simulation'&&status.managedChannel==='simulation'&&
      status.offlineSimulation===true&&status.providerEnabled===false&&status.managedEvolution===true);
    await p.goto(origin+'/rpg');
    await p.getByRole('searchbox').fill(card);
    const link=p.getByRole('link',{name:'进入'+item.name,exact:true});
    assert.equal(new URL(await link.getAttribute('href')).origin,player);
    await link.click();
    const a=p.frameLocator('iframe').first();
    if(shop){
      for(const id of ['quick0','start','next2','next3','handoff'])await a.locator('#'+id).click();
    }else{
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
    }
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
    assert.match(await input.inputValue(),shop?/8000/:/15:40/);
    await releaseOpening(p);
    await desk.click();
    const mode=shop||width===390?'B':'C';
    await dialog.getByRole('radio',{name:new RegExp('^'+mode+' ·')}).check();
    await snap('setup');
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    await btn(f,'发送').click();
    await stories.first().waitFor();
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    const checkFit=async()=>{
      assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll('.evo-notice,.managed-review,.evo-question,.managed-speaker,.managed-buttons')]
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
    let turns=1;
    async function advance(name){
      if(name){
        await desk.click();
        await btn(dialog,'让'+name+'先开口').click();
        const candidate=dialog.locator('.managed-speaker');
        await btn(candidate,'采用到下轮').waitFor();
        const used=await candidate.locator('.managed-citations').innerText();
        assert.doesNotMatch(used,/余额|现金|毛利|乙件|3470|3495/);
        assert.match(used,shop?/报价到期/:width===390?/自己检查/:/登记了下一场/);
        await checkFit();
        await snap('witness-'+turns);
        await btn(candidate,'采用到下轮').click();
        await candidate.getByText(/已采用，等待续写/).waitFor();
        await close();
      }
      await f.locator('.managed-strip .managed-next').click();
      await stories.nth(turns++).waitFor();
    }
    await desk.click();
    const labels=shop?['购置收银台','购置一格卡包架','购入两包标准散包','将两包移到货架','报价每包 25 元']:
      ['付清甲件余款','领取甲件','签收甲件'];
    const schedule=dialog.locator('.evo-notice');
    const time=async value=>{
      await schedule.locator('strong').filter({hasText:value}).waitFor();
      assert.equal(await schedule.locator('strong').first().innerText(),value);
    };
    const wait=shop?'报价后等候 5 分钟':'在铺里等候';
    const cross=shop?wait:'步行去钟楼赴约';
    const event=shop?'确认顾客已当面支付 25 元并交出一包':'登记本场试灯';
    for(const label of labels)await confirm(label);
    await time(shop?'09:00':'15:50');
    await close();
    await advance();
    await desk.click();
    await confirm(wait);
    await time(shop?'09:05':'16:00');
    await btn(dialog,'预览'+cross).click();
    const draft=dialog.locator('.managed-review');
    await draft.locator('.evo-deadline').waitFor();
    const preview=await draft.innerText();
    assert.match(preview,shop?/09:10/:/16:10/);
    assert.match(preview,shop?/报价失效/:/已截止/);
    await checkFit();
    await snap('cross');
    await btn(dialog,'取消提案').click();
    await dialog.getByText(/已取消，状态未变/).waitFor();
    await time(shop?'09:05':'16:00');
    await confirm(cross,width===390);
    await time(shop?'09:10':'16:10');
    assert.ok(await btn(dialog,'预览'+event).isDisabled());
    if(shop){
      await close();
      await input.fill('确认当面成交');
      await btn(f,'提议行动').click();
      await dialog.getByRole('status').filter({hasText:/有效期/}).waitFor();
      assert.equal(await draft.count(),0);
      await time('09:10');
      await snap('blocked');
      await close();
      await input.fill('');
    }else{
      const follow=width===390?'自行查灯':'登记下场';
      await dialog.locator('.evo-question select').selectOption('balance');
      await checkFit();
      await snap('goal');
      await btn(dialog,'看看还有什么机会').click();
      await btn(dialog,'采纳机会').waitFor();
      await dialog.locator('.managed-review button:enabled').first().waitFor();
      assert.match(await draft.innerText(),new RegExp(follow));
      const proposal=await draft.innerText();
      await checkFit();
      await snap('review');
      await page.reload();
      await btn(f,'查看提案').click();
      assert.equal(await draft.innerText(),proposal);
      await btn(dialog,'采纳机会').click();
      await btn(dialog,'采纳机会').waitFor({state:'detached'});
      await time('16:10');
      assert.match(await schedule.innerText(),/已采纳/);
      await confirm(follow);
      await time(width===390?'16:15':'16:20');
      assert.match(await schedule.innerText(),/后续行动已完成/);
      await dialog.getByText('事件依据与人物所知',{exact:true}).click();
      const comparison=dialog.locator('.managed-alternative');
      await comparison.filter({hasText:'不可比较'}).waitFor();
      assert.doesNotMatch(await comparison.innerText(),/其余行动不变/);
      await comparison.scrollIntoViewIfNeeded();
      await snap('comparison');
      await checkFit();
      await snap('follow');
      await close();
    }
    await advance(shop?'到店顾客':'钟楼赴约者');
    await page.reload();
    await stories.nth(turns-1).waitFor();
    const last=stories.nth(turns-1),expected=shop?/报价已经过期/:width===390?/自己看过纸灯/:/下场的登记簿/;
    await last.scrollIntoViewIfNeeded();
    await last.filter({hasText:expected}).waitFor();
    const history=await last.innerText();
    assert.match(history,expected);
    if(!shop)assert.doesNotMatch(history,/其余行动不变/);
    assert.match(await desk.innerText(),shop?/3470 元/:/30 珂尔/);
    assert.equal(writes.filter(k=>k==='explore').length,shop?0:1);
    assert.equal(writes.filter(k=>k==='confirm').length,7);
    assert.equal(writes.filter(k=>k==='send').length,turns);
    await snap('reload');
    // Enable the archived branch plugin only in this disposable simulation, as in the v4 history test.
    await enableFork(page,root,sessionId);
    await stories.nth(turns-1).waitFor();
    const fork=2;
    await btn(f,'⑂ 分支').nth(fork-1).click();
    await btn(f,'创建并进入').click();
    const originNote=f.locator('.route-origin').filter({hasText:'从原对话第 '+fork+' 回合延续的分支'});
    await originNote.waitFor();
    // The outer shell changes route after the new frame first appears.
    // Check both the branch in storage and its stable view after reloading.
    const opened=reads.findLast(([code,id])=>code===200&&id.startsWith('branch-'));
    assert.ok(opened);
    const stored=await (await page.request.get(root+'sessions/'+opened[1],{maxRedirects:0})).json();
    assert.equal(stored.turns.length,fork);
    assert.equal(stored.parentId,sessionId);
    await page.reload();
    await originNote.waitFor();
    await stories.nth(fork-1).waitFor();
    assert.equal(await stories.count(),fork);
    await desk.click();
    await time(shop?'09:00':'15:50');
    assert.equal(await dialog.locator('.evo-question').count(),0);
    await confirm(shop?wait:cross);
    await time(shop?'09:05':'16:00');
    await confirm(event);
    assert.equal(await dialog.locator('.evo-question').count(),0);
    await checkFit();
    await close();
    await f.locator('.managed-strip .managed-next').click();
    await stories.nth(fork).waitFor();
    await page.reload();
    await originNote.waitFor();
    await stories.nth(fork).waitFor();
    assert.equal(await stories.count(),fork+1);
    assert.match(await desk.innerText(),shop?/3495 元/:/30 珂尔/);
    await desk.click();
    await time(shop?'09:05':'16:00');
    await snap('fork');
    assert.deepEqual(errors,[]);
    assert.equal(writes.filter(k=>k==='confirm').length,9);
    results.push({key,mode,preview,turns,fork,writes,history});
    console.log(key,'OK',turns,'turns');
  }catch(e){
    if(page)await snap('error').catch(()=>{});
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
  await api(path+'/plugins/'+pluginId+'/enable',{...spec,permissions:p.permissions,expectedRegistryRevision:(await api('plugins')).revision,
    sessionId:id,expectedSessionRevision:s.revision,operationId:crypto.randomUUID()});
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
