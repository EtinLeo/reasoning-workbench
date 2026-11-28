import {SOCIAL_STEPS, draftMessages, issueMessages, parseReviewQuestions, fallbackReviewQuestions, reviewMessages, finalMessages, parsePublicAnswer, unresolvedQuestions} from './social-collaboration-plan.mjs';
import {advancedPlan} from './advanced-collaboration-plan.mjs';
import {executeAdvanced} from './advanced-collaboration.mjs';
import {ModelCallError} from './collaboration-provider.mjs';

export const MODES=Object.freeze({single:1,collaboration:SOCIAL_STEPS.length,pro:advancedPlan('pro').length,math:advancedPlan('math').length});
export function verifyInput(body){
 if(!body||typeof body!=='object'||!Object.hasOwn(MODES,body.mode))throw new TypeError('未识别的回答模式。');
 if(!Array.isArray(body.messages)||body.messages.length<1||body.messages.length>31)throw new TypeError('对话必须包含 1 至 31 条消息。');
 const context=body.messages.map((m,i)=>{
   const role=i%2===0?'user':'assistant';
   if(m?.role!==role||typeof m?.content!=='string'||!m.content.trim()||m.content.length>(role==='user'?20000:80000))throw new TypeError('对话中有无效消息。');
   return {role,content:m.content};
 });
 if(context.at(-1).role!=='user'||context.reduce((s,m)=>s+m.content.length,0)>100000)throw new TypeError('对话必须以提问结束且总长不超过十万字符。');
 return {mode:body.mode,context};
}
export async function runWorkflow({mode,context,complete,signal,onProgress=()=>{}}){
 const records=[], warnings=new Set();
 let calls=0;
 const checkActive=async()=>signal?.throwIfAborted();
 const warn=async(message)=>{if(message)warnings.add(message);};
 async function call(step,messages,issues){
  await checkActive();calls++;
  onProgress({step:step.id,phase:step.phase,state:'running',calls,total:MODES[mode]});
  let record={id:step.id,phase:step.phase,state:'failed',content:'',error:null};
  try {
   const response=await complete({step,messages,signal});
   await checkActive();
   const parsed=step.id==='flash'?{content:response.content}:parsePublicAnswer(response.content,issues);
   record={...record,state:response.partial?'partial':'complete',content:parsed.content,checks:parsed.checks||[],summary_source:parsed.summarySource};
   if(response.partial)await warn('有步骤达到了输出上限。');
   return {...record,content:['issues','planning','choosing'].includes(step.phase)?response.content:record.content};
  }catch(e){
   record.error=e instanceof ModelCallError?e.message:'此步骤未完成。';
   throw e;
  } finally {
   records.push(record);
   onProgress({step:step.id,phase:step.phase,state:record.state,calls,total:MODES[mode]});
  }
 }
 if(mode==='single'){
   const result=await call({id:'flash',phase:'synthesizing',model:'primary',maxTokens:8192},context);
   return {answer:result.content,calls,warning:[...warnings].join(' ')};
 }
 if(mode==='pro'||mode==='math'){
   const steps=advancedPlan(mode);
   const result=await executeAdvanced({mode,context,call,getSteps:async()=>steps.flatMap(step=>records.filter(r=>r.id===step.id)),checkActive,saveQuestions:async()=>{},saveUnresolved:async()=>{},saveWarning:warn,saveRoutes:async()=>{},markSummary:async()=>{}});
   return {answer:result.final.content,calls,warning:[...warnings].join(' ')};
 }
 const group=async(phase,build,issues)=>Promise.allSettled(SOCIAL_STEPS.filter(s=>s.phase===phase).map(s=>call(s,build(),issues)));
 await group('drafting',()=>draftMessages(context)); await checkActive();
 const byPhase=phase=>SOCIAL_STEPS.filter(s=>s.phase===phase).flatMap(s=>records.filter(r=>r.id===s.id));
 const drafts=byPhase('drafting');
 if(!drafts.some(r=>r.content))throw new ModelCallError('没有收到独立答复，已停止后续步骤。');
 let issues;
 try{
  const result=await call(SOCIAL_STEPS.find(s=>s.phase==='issues'),issueMessages(context,drafts));
  issues=parseReviewQuestions(result.content);
 }catch{
  await checkActive(); issues=fallbackReviewQuestions(); await warn(issues.warning);
 }
 await group('reviewing',()=>reviewMessages(context,issues),issues); await checkActive();
 const reviews=byPhase('reviewing');
 if([...drafts,...reviews].some(r=>!r.content))await warn('部分独立作答或审校未完成。');
 const result=await call(SOCIAL_STEPS.find(s=>s.phase==='synthesizing'),finalMessages(context,drafts,issues,reviews));
 return {answer:result.content,calls,warning:[...warnings].join(' '),unresolved:unresolvedQuestions(issues,reviews).length};
}
