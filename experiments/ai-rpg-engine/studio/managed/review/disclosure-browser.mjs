// Run only against a disposable two-port R5 hall with no provider. No production hosts.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(MANAGED_BROWSER&&MANAGED_OUTPUT&&isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'browser-'));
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
      status.offlineSimulation===true&&status.providerEnabled===false&&status.managedDisclosure===true);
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
    await btn(f,'确认启用托管').click();
    await dialog.waitFor({state:'hidden'});
    await btn(f,'发送').click();
    await stories.first().waitFor();
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    const checkFit=async()=>{
      assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll('.managed-preview,.managed-route,.managed-speaker')]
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
    const proposal=dialog.getByRole('group',{name:'确认传达范围'});
    async function propose(line){
      await input.fill(line);
      await btn(f,'提议行动').click();
      await proposal.waitFor();
      await checkFit();
      return proposal.innerText();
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
        if(name==='画师'){
          if(turns===4)assert.doesNotMatch(used,/报价|原话|25|收款|付款/);
          else assert.match(used,/25/);
        }
        if(!shop&&turns===5)assert.match(used,/签收/);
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
      ['付清甲件余款','领取甲件','签收甲件','在铺里等候','步行去钟楼赴约'];
    for(const label of labels)await confirm(label);
    await close();
    await advance(shop?'到店顾客':'钟楼赴约者');
    const line=shop?'把报价和顾客原话留给画师':'我告诉对方，甲件拿到了，还没签收';
    const preview=await propose(line);
    assert.match(preview,shop?/画师[\s\S]*25[\s\S]*到店顾客/:/钟楼赴约者[\s\S]*还没签收/);
    await snap('preview');
    await page.reload();
    await btn(f,'查看提案').click();
    assert.equal(await proposal.innerText(),preview);
    await btn(dialog,'取消提案').click();
    await dialog.getByText(/已取消，状态未变/).waitFor();
    await dialog.getByText('交接与来源 · 0',{exact:true}).waitFor();
    await close();
    assert.equal(await propose(line),preview);
    await confirm(null,width===390);
    await close();
    if(shop){
      await advance();
      await desk.click();
      await confirm('确认顾客已当面支付 25 元并交出一包');
      await close();
      await advance('到店顾客');
      const delivery=await propose('把封套交给画师');
      assert.doesNotMatch(delivery,/25|到店顾客|付款/);
      await confirm();
      await close();
      await advance('画师');
    }else{
      await advance('钟楼赴约者');
      for(const text of ['我们在附近走了走。','我回到长椅旁。']){
        await input.fill(text);
        await btn(f,'发送').click();
        await stories.nth(turns++).waitFor();
      }
    }
    await page.reload();
    await stories.nth(turns-1).waitFor();
    const contents=await propose(shop?'和画师一起看便笺':'把甲件签收记录给他看');
    assert.match(contents,shop?/25[\s\S]*到店顾客/:/15:50/);
    await confirm();
    await close();
    await advance(shop?'画师':'钟楼赴约者');
    await page.reload();
    await stories.nth(turns-1).waitFor();
    assert.match(await desk.innerText(),shop?/3495 元/:/30 珂尔/);
    await desk.click();
    await dialog.getByText('交接与来源 · '+(shop?3:2),{exact:true}).click();
    const route=dialog.locator('.managed-route');
    await route.waitFor();
    assert.equal(await route.locator('ol > li').count(),shop?3:2);
    const history=await route.innerText();
    assert.match(history,shop?/报价[\s\S]*封套[\s\S]*已看到便笺/:/还没签收[\s\S]*看到凭据摘录[\s\S]*15:50/);
    await checkFit();
    await route.scrollIntoViewIfNeeded();
    await snap('history');
    assert.deepEqual(errors,[]);
    assert.equal(writes.filter(k=>k==='confirm').length,shop?9:7);
    assert.equal(writes.filter(k=>k==='send').length,turns);
    await close();
    // Enable the archived branch plugin only in this disposable simulation, as in the v4 history test.
    await enableFork(page,root,sessionId);
    await stories.nth(turns-1).waitFor();
    const fork=shop?3:2;
    await btn(f,'⑂ 分支').nth(fork-1).click();
    await btn(f,'创建并进入').click();
    const originNote=f.locator('.route-origin').filter({hasText:'从原对话第 '+fork+' 回合延续的分支'});
    await originNote.waitFor();
    await stories.nth(fork-1).waitFor();
    assert.equal(await stories.count(),fork);
    await desk.click();
    await dialog.getByText('交接与来源 · '+(shop?1:0),{exact:true}).waitFor();
    await close();
    const branchBalance=shop?/3470 元/:/30 珂尔/;
    assert.match(await desk.innerText(),branchBalance);
    await input.fill('在分支继续。');
    await btn(f,'发送').click();
    await stories.nth(fork).waitFor();
    await page.reload();
    await originNote.waitFor();
    await stories.nth(fork).waitFor();
    assert.equal(await stories.count(),fork+1);
    assert.match(await desk.innerText(),branchBalance);
    await snap('fork');
    assert.deepEqual(errors,[]);
    assert.equal(writes.filter(k=>k==='confirm').length,shop?9:7);
    results.push({key,turns,fork,writes,history});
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
