// Test only. A brand new, disposable --managed-consent hall is required.
// Browser traffic is restricted to the two supplied local origins.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join,isAbsolute} from 'node:path';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {nextCard} from './transfer-cases.mjs';
import {findDirectCard} from '../consent/catalog.mjs';
import {headers} from './agreement-paths.mjs';
import {source,counts} from './transfer-trial.mjs';
import {expected} from './transfer-cases.mjs';

const [site,port]=process.argv.slice(2);
assert.ok(site!==port&&[site,port].every(x=>/^[1-9]\d{3,4}$/.test(x)&&Number(x)<=65535));
const origin='http://127.0.0.1:'+site,player='http://127.0.0.1:'+port;
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
assert.ok(isAbsolute(MANAGED_BROWSER)&&isAbsolute(MANAGED_OUTPUT));
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const {entry,doc}=source(nextCard),pack=findDirectCard(entry.id,entry.configSha256);
const dir=await mkdtemp(join(MANAGED_OUTPUT,'transfer-qa-'));
const save=(name,v)=>writeFile(join(dir,name+'.json'),JSON.stringify(v,null,2),{flag:'wx'});
const btn=(f,name)=>f.getByRole('button',{name,exact:true});
console.log(dir);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
try{
  const results=[];
  for(const width of [390,1365])for(const [preset,answer] of nextCard.cases){
    const c=await browser.newContext({viewport:{width,height:width===390?844:890}});
    c.setDefaultTimeout(22000);
    const key=preset+'-'+width;
    try{results.push(await visit(c,key,preset,answer,width));}
    catch(error){
      for(const [i,p] of c.pages().entries()){
        await p.screenshot({path:join(dir,key+'-error-'+i+'.png')}).catch(()=>{});
        for(const fr of p.frames())console.log((await fr.locator('body').innerText({timeout:900}).catch(()=>'' )).slice(-350));
      }
      throw error;
    }finally{await c.close();}
  }
  await save('checks',results);
}finally{await browser.close();}

async function visit(c,key,preset,answer,width){
  const errors=[],writes=[],responses=[];
  c.on('response',r=>{if(r.url().includes('/chat/api/'))responses.push([r.request().method(),r.url().split('/').at(-1).split('?')[0],r.status()]);});
  await c.route('**/*',route=>[player,origin].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
  c.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  const json=async path=>{
    const r=await c.request.get(origin+path,{maxRedirects:0});
    assert.equal(r.status(),200);
    return r.json();
  };
  const item=(await json('/rpg-hall.json')).entries.find(e=>e.name===entry.name);
  const root='/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
  const status=await json(root+'status');
  assert.ok(status.mode==='controlled-simulation'&&status.offlineSimulation===true&&
    status.providerEnabled===false&&status.managedAgreement===true);
  const q=pack.presets.find(x=>x.id===preset),d=pack.scenes.get(q.rules.id).d;
  const hall=await c.newPage();
  await hall.goto(origin+'/rpg');
  await hall.getByRole('searchbox').fill('像素之魂');
  const link=hall.getByRole('link',{name:'进入'+entry.name,exact:true});
  const start=await link.getAttribute('href');
  assert.equal(new URL(start).origin,player);
  await link.click();
  const form=hall.frameLocator('iframe').first();
  await form.locator('#enter').click();
  await form.locator('#name').fill('许南');
  await form.locator('#scene0').click();
  await form.locator('#craft0').click();
  await form.locator('#learn').click();
  await form.locator('#goal').fill(nextCard.questions[0][0]);
  await form.locator('#preview').click();
  await form.locator('#handoff').click();
  const [p]=await Promise.all([c.waitForEvent('page'),btn(hall,'带入聊天草稿').click()]);
  const frame=p.frameLocator('iframe').first(),dialog=frame.locator('.managed-dialog');
  const input=frame.getByLabel('对话输入'),open=frame.locator('.managed-entry');
  const stories=frame.locator('article .model-output'),panel=dialog.locator('.visit-panel');
  const snap=part=>p.screenshot({path:join(dir,key+'-'+part+'.png')});
  let id;
  p.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(r.method()!=='POST'||!path.startsWith(root))return;
    writes.push(path.split('/').at(-1));
    if(path.endsWith('/managed/enable'))id=path.split('/').at(-3);
  });
  await btn(frame,'本机模拟').waitFor();
  const draft=await input.inputValue();
  for(const text of ['许南','社区双椅试玩','声音设计',nextCard.questions[0][0]])assert.ok(draft.includes(text),text);
  const api=player+'/rpg-app/api/authoring/presentations/';
  const url=hall.frames().map(f=>f.url()).find(u=>u.startsWith(api+'frames/'));
  const token=url.slice((api+'frames/').length);
  assert.match(token,/^[a-f0-9]{48}$/);
  const res=await c.request.post(api+'release',{headers:{Origin:player,'X-Authoring-Request':'1'},data:{token},maxRedirects:0});
  assert.ok(res.ok()&&(await res.json()).released);
  await hall.close();
  await open.click();
  await dialog.getByRole('radio',{name:q.label,exact:true}).check();
  await snap('setup');
  await btn(frame,'确认启用托管').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await input.inputValue(),draft);
  await btn(frame,'发送').click();
  await stories.first().waitFor();
  const close=async()=>{await btn(dialog,'关闭').click();await dialog.waitFor({state:'hidden'});};
  const fit=async()=>assert.ok(await dialog.evaluate(node=>[node,...node.querySelectorAll(
    '.visit-panel,.managed-review,.visit-time,.visit-history,.managed-speaker,.managed-buttons')]
    .every(el=>el.scrollWidth<=el.clientWidth+1)),'dialog overflow');
  const send=async(i,text)=>{
    await close();await input.fill(text);await btn(frame,'发送').click();
    await stories.nth(i-1).waitFor();await open.click();
  };
  const perform=btn(dialog,'预览'+d.steps.perform.label);
  const confirm=async(step,lose=false)=>{
    if(step)await btn(dialog,'预览'+d.steps[step].label).click();
    await btn(dialog,'确认执行').waitFor();
    await fit();
    if(lose)await p.route('**/managed/confirm',async route=>{
      const r=await route.fetch({maxRedirects:0,maxRetries:0});
      assert.equal(r.status(),200);
      await route.abort('failed');
    },{times:1});
    await btn(dialog,'确认执行').click();
    if(lose)await btn(dialog,'核对本次操作').click();
    await btn(dialog,'确认执行').waitFor({state:'detached'});
    await dialog.getByRole('status').filter({hasText:'已完成'}).waitFor();
  };
  await open.click();
  await btn(dialog,'预览'+d.steps.start.label).click({trial:true});
  assert.ok(await perform.isDisabled());
  await confirm('start');
  assert.ok(await perform.isDisabled());
  if(width===390){
    await close();await input.fill(d.steps.inform.example);await btn(frame,'提议行动').click();
    await confirm();
  }else await confirm('inform');
  await send(2,'先等答复。');
  const ask=btn(panel,d.ask);
  await ask.click();
  const reply={accept:d.accepted,decline:d.declined,unknown:'还未核实'}[answer];
  const decision=async()=>{await panel.locator('h3').filter({hasText:reply}).waitFor();await fit();};
  await decision();await snap('decision');
  await send(3,'我先听清答复，暂不办理。');await decision();
  assert.equal(await ask.count(),0);
  if(answer==='accept'){
    await perform.click();
    await btn(dialog,'取消提案').click();
    await btn(dialog,'取消提案').waitFor({state:'detached'});
    await close();
    await input.fill(d.steps.perform.example);await btn(frame,'提议行动').click();
    await btn(dialog,'确认执行').click({trial:true});
    await snap('pending');await p.reload();
    await btn(frame,'查看提案').click();
    await confirm(null,width===390);
    await btn(dialog,'让'+d.actor.name+'先开口').click();
    const speech=dialog.locator('.managed-speaker');
    await btn(speech,'采用到下轮').waitFor();
    assert.ok((await speech.innerText()).includes('一遍'));
    await btn(speech,'采用到下轮').click();
    await speech.getByText(/已采用，等待续写/).waitFor();
  }else{
    assert.ok(await perform.isDisabled());
    await confirm('other');
  }
  await send(4,'继续。');await fit();
  await send(5,nextCard.questions[1][0]);await close();
  await p.reload();await stories.nth(4).waitFor();await open.click();
  await send(6,nextCard.questions[2][0]);
  try{await btn(dialog,'预览'+d.steps.end.label).click({trial:true});}
  catch(error){
    const current=await json(root+'sessions/'+id);
    await save(key+'-failure',{responses,writes,errors,turns:current.turns.length,
      pending:current.managed.review,dialogue:current.managed.dialogue,requests:current.requests,
      page:await frame.locator('body').innerText()});
    throw error;
  }
  assert.ok(await perform.isDisabled());assert.equal(await ask.count(),0);await fit();
  await dialog.locator('summary').filter({hasText:'行动记录'}).click();
  await dialog.locator('.managed-log').first().scrollIntoViewIfNeeded();
  await snap('records');await close();
  await stories.nth(5).evaluate(el=>el.scrollIntoView({block:'start'}));
  await snap('chat');
  assert.ok(id);
  const final=await json(root+'sessions/'+id);
  assert.equal(final.turns[0].input,draft);
  assert.equal(final.turns.length,6);
  assert.equal(writes.filter(x=>x==='send').length,6);
  for(const t of final.turns)assert.deepEqual(headers(t.html),headers(doc.sources.system));
  assert.deepEqual(counts(final,d),expected[answer]);
  assert.equal(final.managed.participant.phase,answer);
  assert.equal(writes.filter(x=>x==='confirm').length,3);
  assert.equal(writes.filter(x=>x==='ask-participant').length,1);
  assert.deepEqual(errors,[]);
  const row={key,start,writes,id,answer,events:final.managed.events,draft,turns:final.turns.length};
  await save(key,row);
  console.log(key,'OK');
  return row;
}
