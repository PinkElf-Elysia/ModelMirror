// One immutable page, strict loopback only. No file routes, logging or API.
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import assert from 'node:assert/strict';

const [file,port='19457']=process.argv.slice(2);
assert.ok(isAbsolute(file)&&file.endsWith('.html')&&/^[1-9]\d{3,4}$/.test(port)&&Number(port)<=65535);
const body=await readFile(file);
assert.ok(body.toString('utf8',0,256).includes('name="rpg-disclosure-review"'));
const client=body.toString('utf8').split('<script>').at(-1).split('</script>')[0];
const signature=createHash('sha256').update(client.replace(/\r\n?/g,'\n')).digest('base64');
const server=createServer((req,res)=>{
  if(!['GET','HEAD'].includes(req.method)||req.url!=='/'||req.headers.host!=='127.0.0.1:'+port){
    res.writeHead(404);res.end();return;
  }
  res.writeHead(200,{
    'Content-Type':'text/html; charset=utf-8','Content-Length':body.length,
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'sha256-"+signature+"'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  });
  res.end(req.method==='HEAD'?undefined:body);
});
server.listen(Number(port),'127.0.0.1',()=>console.log('Read-only review at http://127.0.0.1:'+port+'/'));
