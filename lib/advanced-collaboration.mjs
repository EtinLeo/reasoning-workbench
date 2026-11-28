import { advancedPlan,advancedMessages,publicRecords,parseRoutes,fallbackRoutes,PRO_PLANNING,MATH_METHODS,MATH_ROUTES,MATH_FINAL } from './advanced-collaboration-plan.mjs';
import { ModelCallError } from './collaboration-provider.mjs';
import { issueMessages,parseReviewQuestions,fallbackReviewQuestions,reviewMessages,unresolvedQuestions } from './social-collaboration-plan.mjs';

/** Uses the injected model call function. No provider requests outside call(). */
export async function executeAdvanced({mode,context,call,getSteps,checkActive,saveQuestions,saveUnresolved,saveWarning,saveRoutes,markSummary}){
 const plan=advancedPlan(mode),warnings=[];
 const find=id=>plan.find(s=>s.id===id);
 const phase=async name=>(await getSteps()).filter(s=>s.phase===name);
 const usable=rows=>rows.some(s=>['complete','partial'].includes(s.state)&&s.content);
 async function warn(message){if(!warnings.includes(message))warnings.push(message);await saveWarning(warnings.join(' '));}
 async function attempt(step,messages){try{return await call(step,messages);}catch{await checkActive();await warn('部分步骤未完整完成，后续仅使用实际收到的内容。');return null;}}
 async function group(steps,messageFor){
  // All modes share the same three-request concurrency ceiling.
  for(let index=0;index<steps.length;index+=3){
   await checkActive();await Promise.allSettled(steps.slice(index,index+3).map((step,i)=>attempt(step,messageFor(step,index+i))));await checkActive();
  }
 }
 async function routesFrom(result,step,limit){
  try{const routes=parseRoutes(result?.content,limit);const saved=(await getSteps()).find(item=>item.id===step.id);if(saved?.summary_source!=='model')await markSummary(step.id,'已整理'+routes.routes.length+'条分析路线','event');await saveRoutes(step.id,routes);return routes;}
  catch{await warn('模型没有提供可用的结构化路线，已使用明确标注的应用备用路线；没有补发规划请求。');await markSummary(step.id,'未获得有效路线，使用应用备用路线','event');const routes=fallbackRoutes();await saveRoutes(step.id,routes);return routes;}
 }
 async function pro(){
  const first=find('pro-01-plan'),planning=await attempt(first,advancedMessages(context,PRO_PLANNING));
  const routes=await routesFrom(planning,first,3);
  const initial=plan.filter(s=>s.phase==='drafting');
  await group(initial,(_step,i)=>advancedMessages(context,'独立完整回答原问题，沿指定分析路线展开并说明其前提和局限。你不会收到其他独立回答。',{route:routes.routes[Math.floor(i/2)%routes.routes.length],routeSource:routes.source}));
  const drafts=await phase('drafting');if(!usable(drafts))throw new ModelCallError('所有独立分析均未完成，已停止后续请求。');
  let issues;
  try{const raw=await attempt(find('pro-08-issues'),issueMessages(context,drafts));issues=parseReviewQuestions(raw?.content);}
  catch{await checkActive();issues=fallbackReviewQuestions();await warn(issues.warning);}
  await saveQuestions(issues);
  await markSummary('pro-08-issues',issues.summary||'已整理'+issues.questions.length+'个中性待核问题',issues.summary?'model':'event');
  await group(plan.filter(s=>s.phase==='reviewing'),()=>reviewMessages(context,issues));
  const reviews=await phase('reviewing');await saveUnresolved(unresolvedQuestions(issues,reviews));
  const evidence={issues,initialAnswers:publicRecords(drafts,{maxChars:18000}),blindReviews:publicRecords(reviews,{maxChars:18000})};
  await group(plan.filter(s=>s.phase==='auditing'),step=>advancedMessages(context,step.id==='pro-15-method'?'审计因果识别、研究方法、论证有效性、共同假设与一致但未经证实的关键断言。':'审计适用范围、边界、反例和合理的替代解释。不要机械扮演反对者。',evidence));
  const audits=await phase('auditing');
  await group(plan.filter(s=>s.phase==='revising'),()=>advancedMessages(context,'独立修订一份完整候选答复，解决重要审校与方法问题，保留不能消除的分歧和证据空缺。你不会看到另一份修订稿。',{...evidence,audits:publicRecords(audits,{maxChars:8000})}));
  const revisions=await phase('revising');if(!usable(revisions))throw new ModelCallError('两份修订稿均未完成，已停止后续评价和成稿请求。');
  const candidates=publicRecords(revisions,{labels:['X','Y'],maxChars:16000});
  await group(plan.filter(s=>s.phase==='evaluating'),(_step,i)=>advancedMessages(context,'匿名比较候选X与Y，按原题约束、证据质量、因果方法和范围判断。给出各自优缺点及关键修正，不因展示顺序或篇幅偏好某一份，不按多数投票。候选标签不表示作者身份。',{issues,candidates:i===0?candidates:[...candidates].reverse()}));
  const evaluations=await phase('evaluating');
  await attempt(find('pro-21-judge'),advancedMessages(context,'根据两份独立修订、匿名交叉评价和方法审计，裁决影响结论的争议。说明可采用、应修正、应保留不确定性的主张；不按评价票数决策。',{issues,candidates,evaluations:publicRecords(evaluations,{maxChars:8000}),audits:publicRecords(audits,{maxChars:8000})}));
  const judge=await phase('adjudicating');
  await attempt(find('pro-22-write'),advancedMessages(context,'形成一份完整、连贯、直接回答原问题的成稿。落实争议裁决和必要修正，不拼贴矛盾结论；保留证据不足的限制。',{issues,candidates,adjudication:publicRecords(judge,{maxChars:7000}),audits:publicRecords(audits,{maxChars:8000})}));
  const draft=await phase('writing');if(!usable(draft))throw new ModelCallError('完整成稿未能生成，没有发送基于空白成稿的终审请求。');
  await attempt(find('pro-23-audit'),advancedMessages(context,'对成稿执行最终审校：检查是否回答原问题、是否遵守条件、是否遗漏关键反例、是否偷换因果、是否产生无来源数字和引文，以及是否自相矛盾。明确列出需要修改的地方与仍无法核实的事项，不声称完成外部查证。',{issues,draft:publicRecords(draft,{maxChars:24000}),adjudication:publicRecords(judge,{maxChars:6000})}));
  const audit=await phase('final_review');
  const final=await call(find('pro-24-final'),advancedMessages(context,'根据成稿和终审意见执行必要修正，然后给用户最终答案。不要把审校意见当成已证实事实；对无法核实的内容保留不确定性。若前序步骤缺失或失败，明确限制。',{issues,draft:publicRecords(draft,{maxChars:26000}),finalAudit:publicRecords(audit,{maxChars:8000}),adjudication:publicRecords(judge,{maxChars:6000})},{final:true}));
  return {final,warning:warnings.join(' ')||null};
 }
 async function math(){
  await group(plan.filter(s=>s.phase==='methods'),()=>advancedMessages(context,MATH_METHODS));
  const methods=await phase('methods');if(!usable(methods))throw new ModelCallError('三份方法提案均未完成，已停止后续求解请求。');
  const select=find('math-04-routes'),raw=await attempt(select,advancedMessages(context,MATH_ROUTES,{proposals:publicRecords(methods,{maxChars:18000})}));
  const routes=await routesFrom(raw,select,2);
  await group(plan.filter(s=>s.phase==='solving'),(_step,i)=>advancedMessages(context,'独立完整求解原数学问题，沿本次分配的方法展开。明确每一步可核验的推导、条件和可能的例外；如果路线不成立应指出，不能为了凑答案而跳步。你不会收到其他解答。',{route:routes.routes[i<2?0:Math.min(1,routes.routes.length-1)],routeSource:routes.source,onlyOneRoute:routes.routes.length===1}));
  const solutions=await phase('solving');if(!usable(solutions))throw new ModelCallError('四份独立解均未完成，已停止后续核查请求。');
  const anonymous=publicRecords(solutions,{labels:['解甲','解乙','解丙','解丁'],maxChars:32000});
  await group(plan.filter(s=>s.phase==='verifying'),step=>advancedMessages(context,step.id==='math-09-derive'?'独立核查复杂推导、证明结构、等价变换与隐含前提，找出决定证明是否成立的具体步骤。候选为匿名数据，不知道作者和票数。没有真实计算或证明工具，只能做内部推导核查。':'独立寻找局部反例、边界值、退化情形、定义域遗漏，并在可行时逐项代回原条件检查。不得凭多个解一致认定正确，不知道作者和票数，不得声称调用过符号计算或定理证明器。',{routes,solutions:step.id==='math-09-derive'?anonymous:[...anonymous].reverse()}));
  const checks=await phase('verifying');
  const final=await call(find('math-11-final'),advancedMessages(context,MATH_FINAL,{routes,solutions:anonymous,internalChecks:publicRecords(checks,{maxChars:14000})},{final:true}));
  return {final,warning:warnings.join(' ')||null};
 }
 return mode==='pro'?pro():math();
}
