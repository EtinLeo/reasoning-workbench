import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {modelConfig,createCompletion,ModelCallError} from './lib/collaboration-provider.mjs';
import {verifyInput,runWorkflow,MODES} from './lib/workflows.mjs';

const assets=new Map([['/',['index.html','text/html; charset=utf-8']],['/client.js',['client.js','text/javascript; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']]]);
const csp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
export function makeServer({config=modelConfig(),complete=createCompletion(config)}={}){
 let active=false;
 return createServer(async(req,res)=>{
  res.setHeader('Content-Security-Policy',csp);
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
  const host=req.headers.host||'';
  if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host))return json(403,{error:'此版本仅允许本机访问。'});
  if(req.method==='GET'&&assets.has(req.url)){
   const [name,type]=assets.get(req.url);
   try{const bytes=await readFile(new URL('./public/'+name,import.meta.url));res.writeHead(200,{'Content-Type':type});return res.end(bytes);}catch{return json(404,{error:'资源不存在。'});}
  }
  if(req.method==='GET'&&req.url==='/api/config')return json(200,{demo:config.demo===true,modes:MODES});
  if(req.method!=='POST'||req.url!=='/api/chat')return json(404,{error:'没有这个接口。'});
  if(req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']==='cross-site')return json(403,{error:'仅允许同源浏览器请求。'});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return json(415,{error:'请求须使用 JSON。'});
  if(active)return json(429,{error:'已有一轮正在生成。'});
  let input;
  try{
   let n=0;const parts=[];
   for await(const part of req){n+=part.byteLength;if(n>420_000){res.setHeader('Connection','close');return json(413,{error:'请求太长。'});}parts.push(part);}
   input=verifyInput(JSON.parse(Buffer.concat(parts).toString('utf8')));
  }catch(e){return json(400,{error:e instanceof SyntaxError?'JSON 无效。':e instanceof TypeError?e.message:'无法读取请求。'});}
  if(active)return json(429,{error:'已有一轮正在生成。'});
  active=true;
  const disconnected=new AbortController();
  const close=()=>{if(!res.writableEnded)disconnected.abort();};
  res.once('close',close);
  const signal=AbortSignal.any([disconnected.signal,AbortSignal.timeout(20*60*1000)]);
  res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});res.flushHeaders();
  const line=(event)=>{if(!res.destroyed)res.write(JSON.stringify(event)+'\n');};
  try{
   const result=await runWorkflow({...input,complete,signal,onProgress:p=>line({kind:'progress',...p})});
   line({kind:'result',...result});
  }catch(e){line({kind:'error',error:e instanceof ModelCallError?e.message:signal.aborted?'已停止或超时。':'本轮未能完成。'});}
  finally{active=false;res.off('close',close);res.end();}
 });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const port=Number(process.env.PORT||3030);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT 须为 1–65535 内的整数。');
  const server=makeServer();
  server.listen(port,'127.0.0.1',()=>console.log('打开 http://127.0.0.1:'+port));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
