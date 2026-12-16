import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {need} from '../../../agent-core/contracts.mjs';

const data=process.argv[2];
need(/^offline-replay-[a-zA-Z0-9_-]{6}$/.test(data),'REPLAY_DIR');
const file=join('C:/tmp/mm-rpg-managed-phase2-r1/gemini-v1',data,'index.html');
const host='127.0.0.1',port=19365;
createServer(async(req,res)=>{
  if(req.headers.host!==host+':'+port||req.url!=='/'||!['GET','HEAD'].includes(req.method)){
    res.writeHead(404);res.end();return;
  }
  try{
    const content=await readFile(file);
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':content.length,
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Referrer-Policy':'no-referrer','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:content);
  }catch{res.writeHead(503);res.end();}
}).listen(port,host,()=>console.log('Read only http://'+host+':'+port+'/'));
