import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {modelConfig,createCompletion,ModelCallError} from '../lib/collaboration-provider.mjs';
import {runWorkflow,verifyInput,MODES} from '../lib/workflows.mjs';
import {makeServer} from '../server.mjs';

const messages=[{role:'user',content:'这是合成测试问题。'}];
for(const [mode,n] of Object.entries({single:1,collaboration:8,pro:24,math:11})){
 test(mode+': workflow completes all original steps and final response',async()=>{
  const seen=[];const complete=createCompletion({demo:true});const out=await runWorkflow({mode,context:messages,complete,onProgress:x=>seen.push(x),signal:new AbortController().signal});
  assert.equal(MODES[mode],n);assert.equal(out.calls,n);assert.match(out.answer,/演示模式/);
  assert.equal(out.warning,'');assert.equal(seen.length,n*2);assert.equal(seen.filter(x=>x.state==='complete').length,n);
 });
}
test('thinking reviewers receive neutral issues, not drafts',async()=>{
 const complete=createCompletion({demo:true});
 const draftTag='MARKER:PRIVATE-DRAFT';
 const planned=[];
 const result=await runWorkflow({mode:'collaboration',context:messages,complete:async args=>{
  const {step,messages}=args;
  planned.push(step);
  if(step.phase==='drafting')return {content:JSON.stringify({answer:draftTag})};
  if(step.phase==='reviewing'){
    assert.ok(!JSON.stringify(messages).includes(draftTag));
    assert.ok(messages.at(-1).content.includes('示例结论'));
  }
  if(step.phase==='synthesizing')assert.ok(messages.at(-1).content.includes(draftTag));
  return complete(args);
 }});
 assert.equal(result.calls,8);assert.equal(planned.filter(s=>s.model==='secondary').length,2);
});
test('bad internal structure is disclosed without retry',async()=>{
 const complete=createCompletion({demo:true});
 let count=0;
 const result=await runWorkflow({mode:'collaboration',context:messages,complete:async args=>{
  count++;return args.step.phase==='issues'?{content:'invalid'}:complete(args);
 }});
 assert.equal(count,8);assert.match(result.warning,/备用审校问题/);
});
test('provider submits only to configured base URL and returns public text',async()=>{
 const config=modelConfig({MODEL_BASE_URL:'https://example.com/v1/',MODEL_API_KEY:'test-token',MODEL_PRIMARY:'model-a',MODEL_SECONDARY:'model-b'});
 let args;
 const complete=createCompletion(config,async (...a)=>{
  args=a;return Response.json({choices:[{finish_reason:'length',message:{content:'公开结果',reasoning_content:'hidden'}}]});
 });
 const result=await complete({step:{id:'example',phase:'drafting',model:'secondary',maxTokens:4096},messages});
 assert.equal(args[0],'https://example.com/v1/chat/completions');
 assert.equal(args[1].redirect,'error');assert.equal(JSON.parse(args[1].body).model,'model-b');
 assert.deepEqual(result,{content:'公开结果',partial:true});
});
test('provider validation and body errors do not echo secrets',async()=>{
 assert.throws(()=>modelConfig({MODEL_BASE_URL:'https://a:b@example.test/v1',MODEL_API_KEY:'test-token',MODEL_PRIMARY:'model-a'}),/不含凭据/);
 const completion=createCompletion({endpoint:'https://example.com/v1/chat/completions',primary:'x',key:'test-token'},async()=>new Response('DO-NOT-ECHO',{status:401}));
 await assert.rejects(completion({step:{id:'flash',phase:'drafting'},messages}),e=>e instanceof ModelCallError&&/401/.test(e.message)&&!/DO-NOT-ECHO/.test(e.message));
});
test('inputs reject browser overrides, system messages, and oversized history',()=>{
 assert.throws(()=>verifyInput({mode:'constructor',messages}),/模式/);
 assert.throws(()=>verifyInput({mode:'single',messages:[{role:'system',content:'x'}]}),/无效消息/);
 assert.throws(()=>verifyInput({mode:'single',messages:[{role:'user',content:'x'.repeat(20001)}]}),/无效消息/);
 assert.deepEqual(verifyInput({mode:'single',messages,endpoint:'https://example.com'}),{mode:'single',context:messages});
});
test('HTTP entry point serves a private local demo and guards paid calls',async t=>{
 const {origin,server,request}=await launch(t);
 let r=await fetch(origin);assert.equal(r.status,200);assert.match(await r.text(),/提问工作台/);assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
 r=await fetch(origin+'/client.js');assert.equal(r.status,200);
 r=await fetch(origin+'/api/config');assert.equal((await r.json()).demo,true);
 r=await request({Origin:'https://example.com'});assert.equal(r.status,403);
 r=await request({Origin:origin,'Content-Type':'text/plain'});assert.equal(r.status,415);
 r=await request();assert.equal(r.status,403);
 r=await request({Origin:origin});assert.equal(r.status,200);
 const events=(await r.text()).trim().split('\n').map(JSON.parse);
 assert.equal(events.at(-1).kind,'result');assert.equal(events.at(-1).calls,8);
 assert.equal(server.listening,true);
});
test('stopping a client cancels work',async t=>{
 const {origin,request}=await launch(t,{config:{demo:true},complete:async({signal})=>{
  await sleep(10000,null,{signal});
  throw new Error('should stop first');
 }});
 const controller=new AbortController();
 const r=await request({Origin:origin},controller.signal);
 assert.equal(r.status,200);
 controller.abort();
 await assert.rejects(r.text());
});
async function launch(t,options={config:{demo:true}}){
 const server=makeServer(options);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const origin='http://127.0.0.1:'+server.address().port;
 return {origin,server,request:(headers={},signal)=>fetch(origin+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({mode:'collaboration',messages}),signal})};
}
