// Local, read-only comparison viewer. No directory listing, arbitrary files,
// request forwarding or endpoint for live generation.
import {createServer} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {join,isAbsolute,basename} from 'node:path';
import {need} from '../../../agent-core/contracts.mjs';
const [path,requested='19447']=process.argv.slice(2);
need(path&&isAbsolute(path)&&/^[1-9]\d{3,4}$/.test(requested)&&Number(requested)<=65535,'REVIEW_ARGS');
const dir=await realpath(path),host='127.0.0.1';
need(/^paired-[a-zA-Z0-9_-]{6}$/.test(basename(dir)),'REVIEW_DIR');
const archive=await readFile(join(dir,'comparison.json'));
const payload=JSON.parse(archive);
need(payload.format==='managed-context-evidence/1'&&payload.calls===0,'INVALID_OFFLINE_PAIR');
const views=new Map([
  ['/',['text/html','boundary.html']],['/reader.css',['text/css','boundary.css']],
  ['/viewer.js',['text/javascript','boundary-client.mjs']],['/evidence.json',['application/json',null]]
]);
const server=createServer(async(req,res)=>{
  const route=views.get(req.url);
  if(req.headers.host!==host+':'+requested||!route||!['GET','HEAD'].includes(req.method)||
    req.headers['sec-fetch-site']==='cross-site'&&req.url!=='/'){
    res.writeHead(404);res.end();return;
  }
  try{
    const [type,file]=route,body=file?await readFile(new URL(file,import.meta.url)):archive;
    res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Content-Length':body.length,
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
      'Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
    res.end(req.method==='HEAD'?undefined:body);
  }catch{res.writeHead(503);res.end();}
});
server.listen(Number(requested),host,()=>console.log('Local evidence http://'+host+':'+requested+'/'));
