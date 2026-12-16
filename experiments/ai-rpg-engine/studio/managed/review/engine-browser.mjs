// Usage: MANAGED_BROWSER=<local playwright install>, MANAGED_OUTPUT=<evidence root>.
// Run against a disposable --managed-engine hall, never a player's library.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {engineCatalog} from '../engine-pack.mjs';

const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const [web,app]=process.argv.slice(2);
assert.ok([web,app].every(v=>/^[1-9]\d{3,4}$/.test(v)&&Number(v)<=65535)&&web!==app);
const origin='http://127.0.0.1:'+web,player='http://127.0.0.1:'+app;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const dir=await mkdtemp(join(MANAGED_OUTPUT,'browser-'));
console.log(dir);
const results=[];
try{
  for(const width of [1365,390])await check(width);
  await writeFile(join(dir,'checks.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}

async function check(width){
  const c=await browser.newContext({viewport:{width,height:width===390?844:890}});
  c.setDefaultTimeout(20000);
  const errors=[],writes=[];
  let p,id,root;
  c.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  await c.route('**/*',r=>[origin,player].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  const api=async (url,data)=>{
    const r=data?await c.request.post(origin+url,{data,headers:{Origin:origin},maxRedirects:0}):
      await c.request.get(origin+url,{maxRedirects:0});
    const json=await r.json();
    assert.ok(r.ok(),json.error);return json;
  };
  const snap=tag=>p.screenshot({path:join(dir,width+'-'+tag+'.png')});
  try{
    const entry=(await api('/rpg-hall.json')).entries.find(row=>row.name==='刀剑神域 · 完整版');
    root='/rpg-app/hall/'+entry.id+'/'+entry.versionId+'/chat/api/';
    const status=await api(root+'status');
    assert.ok(status.offlineSimulation&&status.managedEngine&&!status.providerEnabled);
    const hall=await c.newPage();
    p=hall;
    await hall.goto(origin+'/rpg');
    await hall.getByRole('searchbox').fill('刀剑神域');
    const link=hall.getByRole('link',{name:'进入'+entry.name,exact:true});
    assert.equal(new URL(await link.getAttribute('href')).origin,player);
    await link.click();
    const form=hall.frameLocator('iframe').first();
    await form.locator('#next0').click();
    await form.locator('#period').selectOption({label:'初代SAO · 封闭期'});
    await form.locator('#place').fill('浮城的布市');
    await form.locator('#name').fill('浮舟');
    await form.locator('#aim').fill(engineCatalog[0].opening);
    await form.locator('#next1').click();
    await form.locator('#next2').click();
    await form.locator('#handoff').click();
    [p]=await Promise.all([c.waitForEvent('page'),btn(hall,'带入聊天草稿').click()]);
    const frame=p.frameLocator('iframe').first(),dialog=frame.locator('.managed-dialog');
    const input=frame.getByLabel('对话输入'),entryButton=frame.locator('.managed-entry');
    const stories=frame.locator('article .model-output');
    p.on('request',r=>{
      const path=new URL(r.url()).pathname;
      if(r.method()!=='POST'||!path.startsWith(root))return;
      writes.push(path.split('/').at(-1));
      if(path.endsWith('/managed/enable'))id=path.split('/').at(-3);
    });
    await btn(frame,'本机模拟').waitFor();
    const draft=await input.inputValue();
    assert.match(draft,/浮舟/);assert.match(draft,/信用借车/);
    const prefix=player+'/rpg-app/api/authoring/presentations/';
    const address=hall.frames().map(f=>f.url()).find(u=>u.startsWith(prefix+'frames/'));
    const token=address.slice((prefix+'frames/').length);
    assert.match(token,/^[a-f0-9]{48}$/);
    const released=await c.request.post(prefix+'release',{headers:{Origin:player,'X-Authoring-Request':'1'},data:{token},maxRedirects:0});
    assert.ok(released.ok()&&(await released.json()).released);
    await hall.close();
    const fit=async()=>assert.ok(await dialog.evaluate(node=>[node,...node.querySelectorAll(
      '.managed-review,.engine-option,.engine-review,.managed-values,.managed-buttons')].every(el=>el.scrollWidth<=el.clientWidth+1)),'dialog overflow');
    await entryButton.click();
    await btn(frame,'确认启用托管').waitFor();await fit();await snap('setup');
    await btn(frame,'确认启用托管').click();await dialog.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),draft);
    await btn(frame,'发送').click();await stories.first().waitFor();
    const read=()=>api(root+'sessions/'+id);
    assert.equal((await read()).turns[0].input,draft);
    console.log('opened',width);
    const send=async value=>{await input.fill(value);await btn(frame,'发送').click();};
    const preview=async value=>{await send(value);await dialog.locator('.managed-review').waitFor();await fit();};
    const confirm=async n=>{
      await btn(frame,'确认执行').click();await dialog.waitFor({state:'hidden'});
      await stories.nth(n-1).waitFor();assert.equal(await stories.count(),n);
    };
    const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
    await send('我要借车');
    await frame.getByText(/第 1 步 · 请先找见证人/).first().waitFor();
    assert.equal((await read()).managed.stateRevision,0);
    await preview('请见证人到场，再借手车');
    await confirm(2);
    await preview('我买两份材料，接着留下练习一次。');
    await snap('combined');
    await confirm(3);
    await preview('休息到次日08:30');
    await confirm(4);
    const pluginId='rpg.branch-save',catalog=await api(root+'plugins'),plugin=catalog.plugins.find(i=>i.id===pluginId);
    if(!plugin.installed)await api(root+'plugins/'+pluginId+'/install',{pluginId,version:plugin.version,
      manifestSha256:plugin.manifestSha256,artifactSha256:plugin.artifactSha256,expectedRegistryRevision:catalog.revision,operationId:crypto.randomUUID()});
    await p.reload();await stories.nth(3).waitFor();
    await btn(frame,'插件').click();
    await frame.getByRole('switch',{name:'分支存档：启用',exact:true}).click();
    await frame.getByRole('switch',{name:'分支存档：停用',exact:true}).waitFor();
    await p.reload();await stories.nth(3).waitFor();
    const text='我再练一次，然后把车还回去。';
    await preview(text);
    assert.equal(await btn(frame,'确认执行').count(),0);
    await snap('alternatives');
    assert.equal((await read()).managed.stateRevision,3);
    await btn(frame,'优先归还，放下其余步骤').click();
    await btn(frame,'确认执行').waitFor();await snap('selected');
    await confirm(5);
    await p.reload();await stories.nth(4).waitFor();
    await send('布商现在肯借车吗？');await stories.nth(5).waitFor();
    const early=await read();
    assert.equal(early.turns.length,6);
    assert.match(early.turns[5].html,/押金 20/);
    await btn(frame,'⑂ 分支').nth(3).click();
    await frame.locator('#branch-name').fill('留在织坊');
    await btn(frame,'创建并进入').click();
    await frame.locator('.route-origin').filter({hasText:'从原对话第 4 回合延续的分支'}).waitFor();
    await preview(text);
    await btn(frame,'按原计划，接受逾期').click();
    await btn(frame,'确认执行').waitFor();await fit();
    await dialog.getByRole('checkbox',{name:'确认后先看回执，稍后续写'}).check();
    await btn(dialog,'确认执行').click();
    await btn(dialog,'让布商先开口').waitFor();
    await p.reload();await stories.nth(3).waitFor();
    await entryButton.click();
    await btn(dialog,'让布商先开口').click();
    await btn(dialog,'采用到下轮').click();
    await dialog.locator('.managed-speaker').filter({hasText:'已采用'}).waitFor();
    await fit();await snap('heard');
    await dialog.getByRole('button',{name:/带原话续写/}).click();
    await stories.nth(4).waitFor();await p.reload();await stories.nth(4).waitFor();
    await frame.locator('.managed-spoken').filter({hasText:'逾期归还'}).waitFor();
    await send('物资和练习情况如何？布商还借车吗？');await stories.nth(5).waitFor();
    assert.match(await stories.nth(5).innerText(),/暂缓/);
    await entryButton.click();
    await dialog.locator('summary').filter({hasText:'事件依据与人物所知'}).click();
    await fit();await snap('witnesses');
    await dialog.locator('summary').filter({hasText:'本轮依据'}).click();await fit();await snap('basis');await close();
    await stories.nth(5).evaluate(el=>el.scrollIntoView({block:'start'}));await snap('story');
    assert.deepEqual(errors,[]);
    assert.equal((await read()).managed.stateRevision,4);
    assert.equal(writes.filter(x=>x==='confirm').length,5);
    assert.equal(writes.filter(x=>x==='send').length,8);
    results.push({width,writes,errors,early:early.managed.stateRevision});
    console.log('complete',width);
  }catch(error){
    console.log('writes',writes,'errors',errors);if(p&&!p.isClosed()){
      await snap('failure').catch(()=>{});
      for(const fr of p.frames())console.log((await fr.locator('body').innerText({timeout:800}).catch(()=>'' )).slice(-420));
    }
    throw error;
  }finally{await c.close();}
}
