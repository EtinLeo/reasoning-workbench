const $=id=>document.getElementById(id);
const form=$('form'), input=$('message'), mode=$('mode'), status=$('status'), transcript=$('conversation');
let history=[], active=null;
const labels={single:'Flash',collaboration:'Thinking',pro:'Pro',math:'Solve'};
const states={running:'生成中',complete:'完成',partial:'部分完成',failed:'未完成'};
const phases={planning:'拆解问题',drafting:'独立作答',issues:'定位待核问题',reviewing:'内部审校',auditing:'方法与范围审计',revising:'修订',evaluating:'匿名交叉评估',adjudicating:'裁决',writing:'成稿',final_review:'终审',methods:'提出求解方法',choosing:'选择路线',solving:'独立求解',verifying:'推导和反例核查',synthesizing:'综合回答'};
const bubble=(label,value)=>{
 const a=document.createElement('article'), title=document.createElement('h2'), text=document.createElement('div');
 title.textContent=label;text.textContent=value;a.append(title,text);transcript.append(a);return a;
};
try{const response=await fetch('/api/config');if(response.ok)$('demo').hidden=!(await response.json()).demo;}catch{/* The error is shown on submit. */}
form.addEventListener('submit',async event=>{
 event.preventDefault();
 const prompt=input.value.trim();if(!prompt||active)return;
 const controller=new AbortController();active=controller;$('send').disabled=true;$('stop').disabled=false;$('clear').disabled=true;
 const answerMode=mode.value, userMessage={role:'user',content:prompt}, context=[...history.slice(-30),userMessage];
 const pending=bubble('你',prompt);input.value='';status.textContent='正在连接…';
 let completed=false;
 try{
  const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:answerMode,messages:context}),signal:controller.signal});
  if(!response.ok)throw Error((await response.json()).error||'无法开始生成。');
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let partial='',done=false;
  const onLine=line=>{
    if(!line)return;
    const e=JSON.parse(line);
    if(e.kind==='progress')status.textContent=phases[e.phase]+' · '+states[e.state]+'（已发 '+e.calls+'/'+e.total+' 步）';
    if(e.kind==='error')throw Error(e.error);
    if(e.kind==='result'){
      completed=true;bubble(labels[answerMode],e.answer);
      history=[...context,{role:'assistant',content:e.answer}];
      status.textContent='已完成 · '+e.calls+' 次请求步骤'+(e.warning?' · '+e.warning:'');
    }
  };
  try {
   while(!done){const x=await reader.read();done=x.done;partial+=done?decoder.decode():decoder.decode(x.value,{stream:true});const lines=partial.split('\n');partial=lines.pop();for(const line of lines)onLine(line);}
   onLine(partial);if(!completed)throw Error('连接提前结束，没有收到完整答案。');
  }finally{await reader.cancel().catch(()=>{});}
 }catch(e){status.textContent=controller.signal.aborted?'已停止。':e.message;if(!completed){pending.remove();input.value=prompt;}}
 finally{active=null;$('send').disabled=false;$('stop').disabled=true;$('clear').disabled=false;input.focus();}
});
$('stop').addEventListener('click',()=>active?.abort());
$('clear').addEventListener('click',()=>{if(!active){history=[];transcript.replaceChildren();status.textContent='已清空。';input.focus();}});
