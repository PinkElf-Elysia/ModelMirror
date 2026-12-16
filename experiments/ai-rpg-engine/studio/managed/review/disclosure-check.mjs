// Standalone review QA. Allow only the selected file or a loopback review.
import {createRequire} from 'node:module';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtemp,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {MANAGED_BROWSER,MANAGED_OUTPUT}=process.env;
const [target]=process.argv.slice(2);
assert.ok(isAbsolute(target)||/^http:\/\/127\.0\.0\.1:\d{4,5}\/$/.test(target));
const url=isAbsolute(target)?pathToFileURL(target).href:target;
const {chromium}=createRequire(join(MANAGED_BROWSER,'package.json'))('./index.js');
const dir=await mkdtemp(join(MANAGED_OUTPUT,'review-ui-'));
console.log('Review QA',dir);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
try{
  for(const width of [1365,390]){
    const page=await browser.newPage({viewport:{width,height:width>400?900:844}});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().split('#')[0]===url?r.continue():r.abort());
    const screen=name=>page.screenshot({path:join(dir,width+'-'+name+'.png')});
    const fit=async()=>{
      assert.deepEqual(errors,[]);
      const tooWide=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,aside,.ledger,.known,pre,table,dialog[open]')]
        .filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+1).map(n=>n.tagName+' '+n.className));
      assert.deepEqual(tooWide,[]);
    };
    await page.goto(url+'#tower');
    await page.getByText('读档后出示凭据',{exact:true}).filter({visible:true}).first().waitFor();
    await fit();
    await screen('tower');
    assert.equal(await page.locator('.facts .cited').count(),2);
    await page.locator('#help').click();
    await page.locator('dialog[open]').waitFor();
    await fit();
    await page.keyboard.press('Escape');
    await page.locator('#tab-shop').click();
    await page.locator('.compare').waitFor();
    const known=await page.locator('.facts').innerText();
    await screen('shop');
    assert.match(await page.locator('.ledger').innerText(),/3495/);
    await page.locator('.compare a').last().click();
    await page.locator('.ledger').getByText('3470 元',{exact:true}).waitFor();
    assert.equal(await page.locator('.facts').innerText(),known);
    for(const id of ['tower','shop']){
      await page.locator('#tab-'+id).click();
      for(let n=1;n<=8;n++){
        if(width>400)await page.locator('aside a').nth(n-1).click();
        else await page.getByLabel('选择记录').selectOption(id+'/'+n);
        await page.locator('aside a[aria-current][href="#'+id+'/'+n+'"]').waitFor({state:'attached'});
        await page.locator('.more > details:last-child > summary').click();
        await page.evaluate(()=>document.querySelectorAll('main details').forEach(d=>{d.open=true;}));
        await fit();
      }
    }
    await page.locator('#tab-audit').click();
    await page.locator('.audit').waitFor();
    await screen('audit');
    await page.evaluate(()=>document.querySelectorAll('main details').forEach(d=>{d.open=true;}));
    await fit();
    if(url.startsWith('http:')){
      for(const path of ['trace.json','disclosure.css','review.html']){
        const response=await page.request.get(url+path,{maxRedirects:0});
        assert.equal(response.status(),404);
      }
      assert.equal((await page.request.post(url,{maxRedirects:0})).status(),404);
    }
    await writeFile(join(dir,width+'.json'),JSON.stringify({width,url,checked:16,errors}));
    await page.close();
    console.log(width,'OK, 16 snapshots + audit');
  }
}finally{await browser.close();}
