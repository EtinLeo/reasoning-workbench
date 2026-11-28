import {readdir,readFile,lstat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const allowed=/^(?:\.env\.example|\.gitignore|(?:README|LICENSE|NOTICE)(?:\.md)?|package\.json|server\.mjs|(?:lib|public|tests|scripts|docs)\/[a-zA-Z0-9_.-]+\.(?:mjs|js|html|css|md|csv|json|svg))$/;
const checks=[
 ['credential prefix',/(?:sk-(?:proj-|live-)?|nvapi-|gh[pousr]_|github_pat_|cpk-)[a-zA-Z\d_-]{12,}/],
 ['secret or private-key payload',/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:MODEL_API_KEY|PASSWORD|AUTH_SECRET)[ \t]*=[ \t]*['"]?[^\s'"]{12,}/],
 ['private deployment reference',/(?:[a-z\d-]+\.)?meridion\.cn|\/(?:Users|home\/agent)\/|\/workspace\/scratch\/|\.privaterelay\.appleid\.com/],
 ['personal address',/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.(?:com|cn|net|org|edu)\b/i],
];
const rejected=[];let count=0;
const base=fileURLToPath(new URL('../',import.meta.url));
for(const dir of ['','lib/','public/','tests/','scripts/','docs/']){
 const names=await readdir(resolve(base,dir));
 for(const name of names){
  const rel=dir+name,path=resolve(base,rel);
  if(!dir&&['lib','public','tests','scripts','docs','.git','.env','node_modules'].includes(name))continue;
  const stat=await lstat(path);
  if(!stat.isFile()||!allowed.test(rel)){rejected.push(rel+': 不在发布清单中');continue;}
  const s=await readFile(path,'utf8');count++;
  for(const [label,re] of checks)if(re.test(s))rejected.push(rel+': '+label);
 }
}
if(rejected.length){console.error(rejected.join('\n'));process.exitCode=1;}
else console.log('发布清单和敏感模式检查通过：'+count+' 个文件。');
