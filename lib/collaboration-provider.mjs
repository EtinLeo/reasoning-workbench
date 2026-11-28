export class ModelCallError extends Error {}
export function modelConfig(env=process.env) {
  if (env.DEMO_MODE==='1') return {demo:true};
  const primary=env.MODEL_PRIMARY?.trim(), secondary=env.MODEL_SECONDARY?.trim()||primary;
  const key=env.MODEL_API_KEY?.trim();
  if (!primary || !key || !env.MODEL_BASE_URL?.trim()) throw new ModelCallError('请先配置服务端的模型 API，或启用演示模式。');
  let base;
  try {base=new URL(env.MODEL_BASE_URL.trim());} catch {throw new ModelCallError('模型服务地址格式无效。');}
  const local=['localhost','127.0.0.1','[::1]'].includes(base.hostname);
  if ((base.protocol!=='https:'&&!(base.protocol==='http:'&&local))||base.username||base.password||base.search||base.hash) throw new ModelCallError('模型服务地址须为 HTTPS，且不含凭据、查询参数或片段；本地服务地址允许 HTTP。');
  base.pathname=base.pathname.replace(/\/+$/,'')+'/chat/completions';
  return {primary,secondary,key,endpoint:base.toString(),reasoning:env.AGNES_REASONING==='1'};
}
async function readBounded(response,max=1_000_000){
 const reader=response.body?.getReader(); if(!reader) throw new ModelCallError('模型服务没有返回正文。');
 const decoder=new TextDecoder(); let total=0, out='';
 try {
   while(true){const x=await reader.read(); if(x.done)break; total+=x.value.byteLength; if(total>max)throw new ModelCallError('模型响应超过长度限制。'); out+=decoder.decode(x.value,{stream:true});}
   return out+decoder.decode();
 } finally {await reader.cancel().catch(()=>{});}
}
const demoCompletion=async ({step,signal})=>{
 signal?.throwIfAborted();
 const example={summary:'本地示例',answer:'**演示模式**：这里没有调用模型，也没有发送你的提问。配置兼容 API 后，可以体验完整流程。',
  questions:[{kind:'scope',question:'示例结论适用于什么范围？',why_it_matters:'用于演示审校流程。',evidence_needed:'演示数据。'}],
  routes:[{name:'示例路线',approach:'演示从拆题、核查到综合的过程。'}]};
 return {content:step.id==='flash'?example.answer:JSON.stringify(example),partial:false};
};
export function createCompletion(config, fetchImpl=fetch){
 if(config.demo)return demoCompletion;
 return async({step,messages,signal})=>{
  const synthesis=step.id!=='flash'&&['synthesizing','writing'].includes(step.phase);
  const body={model:step.model==='secondary'?config.secondary:config.primary,messages,stream:false,max_tokens:step.maxTokens,temperature:synthesis?0.3:0.7};
  if(config.reasoning)body.chat_template_kwargs={enable_thinking:synthesis};
  const perCall=AbortSignal.timeout(synthesis?240_000:150_000);
  const deadline=signal?AbortSignal.any([signal,perCall]):perCall;
  try {
   const r=await fetchImpl(config.endpoint,{method:'POST',redirect:'error',signal:deadline,headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)});
   if(!r.ok){await r.body?.cancel().catch(()=>{});throw new ModelCallError('模型服务拒绝了请求（HTTP '+r.status+'）。');}
   let value; try{value=JSON.parse(await readBounded(r));}catch(e){if(e instanceof ModelCallError)throw e;throw new ModelCallError('模型服务返回了无法解析的响应。');}
   const first=value?.choices?.[0], msg=first?.message;
   const content=typeof msg?.content==='string'?msg.content:Array.isArray(msg?.content)?msg.content.filter(x=>x?.type==='text'&&typeof x.text==='string').map(x=>x.text).join(''):'';
   if(!content.trim())throw new ModelCallError('模型未返回可展示的回答。');
   if(first.finish_reason&&!['stop','length'].includes(first.finish_reason))throw new ModelCallError('模型没有正常完成文本回答。');
   return {content:content.slice(0,80000),partial:first.finish_reason==='length'||content.length>80000};
  }catch(e){
   if(signal?.aborted)throw signal.reason;
   if(e instanceof ModelCallError)throw e;
   if(deadline.aborted)throw new ModelCallError('模型请求超时。');
   throw new ModelCallError('模型连接失败。请检查服务地址和网络。');
  }
 };
}
