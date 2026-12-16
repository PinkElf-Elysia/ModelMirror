// Verifies both the static artifact and the served page without writing any
// choice to a player session. The simulated votes are discarded on refresh.
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtemp} from 'node:fs/promises';
import assert from 'node:assert/strict';

const root=process.env.MANAGED_BROWSER,out=process.env.MANAGED_OUTPUT;
assert.ok(isAbsolute(root)&&isAbsolute(out));
const [source]=process.argv.slice(2);
const http=/^http:\/\/127\.0\.0\.1:\d{4,5}\/$/.test(source);
assert.ok(http||isAbsolute(source)&&source.endsWith('.html'));
const target=http?source:pathToFileURL(source).href;
const {chromium}=createRequire(join(root,'package.json'))('./index.js');
const folder=await mkdtemp(join(out,'review-browser-'));
console.log('Read-only checks',folder);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
try{
  for(const width of [1365,390]){
    const c=await browser.newContext({viewport:{width,height:width>400?900:844}});
    const errors=[],extra=[];
    await c.route('**/*',r=>{
      const req=r.request();
      if(req.method()==='GET'&&req.url()===target)return r.continue();
      extra.push(req.url());return r.abort();
    });
    const p=await c.newPage();
    p.setDefaultTimeout(7000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,180));});
    const btn=name=>p.getByRole('button',{name,exact:true});
    const snap=n=>p.screenshot({path:join(folder,n+'-'+width+'.png')});
    const fit=async()=>{
      const spill=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,section,table,details,button,.panel,.field')]
        .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
      assert.deepEqual(spill,[]);
    };
    try{
      await p.goto(target);
      const main=p.locator('main');
      await btn('钟楼试灯').waitFor();
      await fit();await snap('entry');
      let steps=0;
      for(const [tab,groups] of [['钟楼试灯',['A 不设截止','B 规则时钟','C 导演模拟']],['纸汐卡店',['A 不设截止','B 规则时钟']]]){
        await btn(tab).click();
        for(const g of groups){
          await btn(g).click();
          const menu=main.locator('select');
          const values=await menu.evaluate(el=>[...el.options].map(o=>o.value));
          for(const value of values){
            await menu.selectOption(value);
            assert.equal(await menu.inputValue(),value);
            assert.doesNotMatch(await main.innerText(),/undefined|NaN|\[object Object\]/);
            await main.locator('details').evaluateAll(items=>items.forEach(el=>{el.open=true;}));
            await fit();
            steps++;
          }
          if(g.startsWith('C')){
            await menu.selectOption('choice');
            assert.match(await main.innerText(),/尽快离开/);
            await btn('下一步').click();
            assert.match(await main.innerText(),/16:10\s+采纳机会/);
            await btn('下一步').click();
            assert.match(await main.innerText(),/16:20\s+另行确认办理/);
            await snap('registered');
          }
        }
      }
      await btn('盲选比较').click();
      assert.ok(await btn('看选择来源').isDisabled());
      assert.doesNotMatch(await main.innerText(),/规则选择|导演模拟/);
      await fit();await snap('paired');
      for(const group of await main.locator('.review').all()){
        const tie=group.getByText('平局',{exact:true});
        if(await tie.count())await tie.check();
        await group.getByText('更喜欢菜单',{exact:true}).check();
        await group.getByText('可以自由选择',{exact:true}).check();
        await group.locator('textarea').fill('仅检查可用性。');
      }
      await btn('看选择来源').click();
      assert.match(await main.innerText(),/导演模拟/);
      assert.match(await main.getByRole('textbox',{name:'可复制的选择记录'}).inputValue(),/左 C，右 B/);
      await fit();
      await btn('反例与用量').click();
      assert.match(await main.innerText(),/真实调用 0/);
      await main.locator('details').evaluateAll(items=>items.forEach(el=>{el.open=true;}));
      await fit();await snap('negative');
      await p.reload();
      await btn('盲选比较').click();
      assert.ok(await btn('看选择来源').isDisabled());
      assert.equal(await main.locator('input:checked').count(),0);
      assert.deepEqual(extra,[]);assert.deepEqual(errors,[]);
      console.log(width,steps,'steps, reload and hidden sources OK');
    }catch(error){console.error(errors,extra);await snap('error');throw error;}
    finally{await c.close();}
  }
}finally{await browser.close();}
